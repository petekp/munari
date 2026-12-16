// Plume atlas — where released ink is kept: one render target of shelves,
// and the per-frame copy of each released unit's ink out of the capture.
//
// The law: a region stores its unit's ink on the canvas's own pixel grid
// where the canvas has fewer pixels per px than the capture, and texel for
// texel at the capture's density and phase otherwise, with a transparent
// gutter round it. A grain at home then draws, at each canvas pixel, the
// bilinear tap of the capture at that pixel's centre — what it would draw
// sampling the capture itself — and never a neighbour's ink. The copy runs
// in the frame the unit releases, after which no capture reaches the region.
//
// The faults this guards, measured 2026-12-15 on the M2: an unflipped copy
// on WebGPU sampled alpha 0 at every grain, and an implicit-derivative sample
// drew a one-texel line of alpha 165 along each region's left and bottom
// edge. Ownership: this module owns the atlas's sizes, the region a rect
// copies into, and the copy pass. plumePoolLaw places regions on shelves;
// plumeCloud owns when a copy is queued and the atlas's lifetime.

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, all, attribute, float, positionGeometry, texture, varying, vec2, vec4 } from 'three/tsl'
import { alignToTexels, type Rect } from './plumePoolLaw'

// ── sizes ───────────────────────────────────────────────────────────────

// Ink is stored at the canvas's pixel ratio, 2 on most displays, where the
// capture is 3.4 texels per px (Plume.tsx). One visible page of default type
// is 8 lines of ink rects 104px tall: 224 rows each with gutter and shelf at
// 2 per px, 1,792 rows, or 2,016 with a partly shown ninth line, every line
// under 2,010 texels wide. 2048 square holds that page. At the capture's 3.4
// it held about a third of one, so the atlas was 4096 square: 64 MiB where
// this is 16 MiB of RGBA8, allocated at the first release. A display above
// 2 per px fits fewer lines, and a unit with no room waits for the oldest
// flights to leave.
export const ATLAS_SIZE = 2048
// Bands round up to this many texel rows; a line of type is a few shelves.
export const SHELF = 16
export const SHELF_COUNT = ATLAS_SIZE / SHELF
// Transparent texels around each region. A bilinear tap reaches half a
// texel past the region's edge, so one texel would do; two keep a neighbour
// out even where float rounding lands a tap on the boundary.
export const GUTTER = 2
// Units copied in one frame: the copy's instance buffers hold this many.
export const UNIT_CAP = 256

// ── the capture's texel grid ────────────────────────────────────────────

/** Texels per CSS px and the grid's offset in the capture, each axis. */
export interface TexelGrid {
  readonly dx: number
  readonly dy: number
  readonly phaseX: number
  readonly phaseY: number
}

const fraction = (value: number) => value - Math.floor(value)

/**
 * Where the capture's texels fall in its content box. The texture's uv rect
 * selects the box from a store that can be larger (capture.tsx), and a
 * flipped canvas texture puts the box's top at v = offset + repeat.
 */
export function captureTexelGrid(map: THREE.Texture, width: number, height: number): TexelGrid {
  const store = { width: map.width, height: map.height }
  return {
    dx: map.repeat.x * store.width / width,
    dy: map.repeat.y * store.height / height,
    phaseX: fraction(map.offset.x * store.width),
    phaseY: fraction((1 - map.offset.y - map.repeat.y) * store.height),
  }
}

/**
 * The grid ink is stored on: per axis, the canvas's pixels where the canvas
 * draws fewer of them per px than the capture has texels, else the
 * capture's own. `frameLeft` and `frameTop` place the frame's top left on
 * the canvas, in CSS px.
 */
export function storeGrid(capture: TexelGrid, pixelRatio: number, frameLeft: number, frameTop: number): TexelGrid {
  const coarserX = pixelRatio < capture.dx
  const coarserY = pixelRatio < capture.dy
  return {
    dx: coarserX ? pixelRatio : capture.dx,
    dy: coarserY ? pixelRatio : capture.dy,
    phaseX: coarserX ? fraction(frameLeft * pixelRatio) : capture.phaseX,
    phaseY: coarserY ? fraction(frameTop * pixelRatio) : capture.phaseY,
  }
}

// ── regions ─────────────────────────────────────────────────────────────

/** A unit's ink in the atlas: texel origin, and the CSS px it starts from. */
export interface AtlasRegion {
  /** The ink's lower-left texel in the atlas, inside the gutter. */
  readonly x: number
  readonly y: number
  /** Texels per CSS px. */
  readonly dx: number
  readonly dy: number
  /** The aligned box's left and bottom edges in frame CSS px. */
  readonly cssX: number
  readonly cssBottom: number
  /** The region's size with its gutter. */
  readonly texelsWide: number
  readonly texelsTall: number
}

/**
 * The region a rect copies into, before it is placed: aligned to the store
 * grid's texels, at its density unless that would not fit the atlas, in
 * which case exactness gives way to fitting.
 */
export function atlasRegion(rect: Rect, grid: TexelGrid): AtlasRegion | null {
  const room = ATLAS_SIZE - 2 * GUTTER - 2
  const dx = Math.min(grid.dx, room / rect.width)
  const dy = Math.min(grid.dy, room / rect.height)
  if (!(dx > 0 && dy > 0)) return null
  const across = alignToTexels(rect.x, rect.x + rect.width, dx, dx === grid.dx ? grid.phaseX : 0)
  const down = alignToTexels(rect.y, rect.y + rect.height, dy, dy === grid.dy ? grid.phaseY : 0)
  return {
    x: 0,
    y: 0,
    dx,
    dy,
    cssX: across.start,
    cssBottom: down.start + down.texels / dy,
    texelsWide: across.texels + 2 * GUTTER,
    texelsTall: down.texels + 2 * GUTTER,
  }
}

// ── the copy into the atlas ─────────────────────────────────────────────

export type InkCopy = ReturnType<typeof createInkCopy>

/**
 * One instanced quad per region, drawn into the atlas with blending off.
 * Each instance maps its atlas rect to the matching capture rect, so a texel
 * centre samples a capture texel centre, and writes nothing but zero outside
 * the unit's ink.
 *
 * Atlas v counts rows the way the grain material's sampler reads them: from
 * the top on WebGPU, from the bottom on WebGL. Clip-space +y is the top on
 * both, so the copy flips y on WebGPU. Without it the M2 bisect, 2026-12-15,
 * sampled alpha 0 at every grain while the ink sat at 1 − v.
 */
export function createInkCopy(coordinateSystem: THREE.CoordinateSystem) {
  const quad = new THREE.InstancedBufferGeometry()
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3))
  quad.setIndex([0, 1, 2, 0, 2, 3])
  const target = new THREE.InstancedBufferAttribute(new Float32Array(UNIT_CAP * 4), 4)
  const source = new THREE.InstancedBufferAttribute(new Float32Array(UNIT_CAP * 4), 4)
  const ink = new THREE.InstancedBufferAttribute(new Float32Array(UNIT_CAP * 4), 4)
  quad.setAttribute('aTarget', target)
  quad.setAttribute('aSource', source)
  quad.setAttribute('aInkBox', ink)
  quad.instanceCount = 0
  quad.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2)

  const map = texture(new THREE.Texture())
  const material = new MeshBasicNodeMaterial({ blending: THREE.NoBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
  const corner = positionGeometry.xy
  const atlasUv = attribute<'vec4'>('aTarget', 'vec4')
  const rowDirection = coordinateSystem === THREE.WebGPUCoordinateSystem ? vec2(1, -1) : vec2(1, 1)
  material.vertexNode = vec4(atlasUv.xy.add(corner.mul(atlasUv.zw.sub(atlasUv.xy))).mul(2).sub(1).mul(rowDirection), 0, 1)
  const box = attribute<'vec4'>('aSource', 'vec4')
  const sourceUv = varying(box.xy.add(corner.mul(box.zw.sub(box.xy))))
  const inkBox = varying(attribute<'vec4'>('aInkBox', 'vec4'))
  material.outputNode = Fn(() => {
    const inside = all(sourceUv.greaterThanEqual(inkBox.xy)).and(all(sourceUv.lessThanEqual(inkBox.zw)))
    // Level 0 explicitly: under the mask's branch, implicit derivatives are
    // undefined where a pixel quad straddles the ink edge, and the M2 atlas,
    // 2026-12-15, took a coarse mip there as a one-texel line of alpha 165
    // along every region's left and bottom edge.
    // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
    const sample = map.sample(sourceUv).level(float(0)) as Node<'vec4'>
    return inside.select(sample, vec4(0))
  })()

  const mesh = new THREE.Mesh(quad, material)
  mesh.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(mesh)
  return { quad, target, source, ink, map, material, scene, camera: new THREE.OrthographicCamera() }
}

/** Write copy instance `at`: the placed region, and the rect of ink it keeps. */
export function queueCopy(copy: InkCopy, at: number, region: AtlasRegion, rect: Rect, frame: { readonly width: number; readonly height: number }) {
  const left = region.x - GUTTER
  const bottom = region.y - GUTTER
  const right = region.x + region.texelsWide - GUTTER
  const top = region.y + region.texelsTall - GUTTER
  copy.target.array.set([left / ATLAS_SIZE, bottom / ATLAS_SIZE, right / ATLAS_SIZE, top / ATLAS_SIZE], at * 4)
  // The capture rect under the same corners, in the capture's box uv (v up).
  const cssLeft = region.cssX - GUTTER / region.dx
  const cssRight = cssLeft + region.texelsWide / region.dx
  const cssBottom = region.cssBottom + GUTTER / region.dy
  const cssTop = cssBottom - region.texelsTall / region.dy
  copy.source.array.set([
    cssLeft / frame.width, 1 - cssBottom / frame.height,
    cssRight / frame.width, 1 - cssTop / frame.height,
  ], at * 4)
  copy.ink.array.set([
    rect.x / frame.width, 1 - (rect.y + rect.height) / frame.height,
    (rect.x + rect.width) / frame.width, 1 - rect.y / frame.height,
  ], at * 4)
}

/** Draw the copy's instances into `atlas`, keeping what the atlas holds. */
export function drawCopy(renderer: WebGPURenderer, atlas: THREE.RenderTarget, copy: InkCopy) {
  const previous = renderer.getRenderTarget()
  const autoClear = renderer.autoClear
  renderer.autoClear = false
  renderer.setRenderTarget(atlas)
  renderer.render(copy.scene, copy.camera)
  renderer.setRenderTarget(previous)
  renderer.autoClear = autoClear
}
