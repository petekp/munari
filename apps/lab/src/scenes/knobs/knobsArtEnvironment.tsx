// Art environment — `scene.environment` from the artwork itself: the
// same `generateArt` frame the page is drawing, redrawn tiny, wrapped
// equirectangular and baked, so every metal in the scene reflects the
// picture, blurred by its own roughness.
//
// The law: the room is painted where the picture stands, in the art's
// own box. The wrap is a statement about DIRECTION, and it is held to
// it: the picture is painted only where the picture actually stands,
// projected through three's own equirect mapping by `knobsEnvironment`,
// and the rest of the sphere is a dim studio. Camera-facing surfaces
// therefore mirror a dark room, which is what is behind the viewer.
// Painting the artwork there instead was a measured bug — the knob faces
// took the picture's magenta, and which magenta depended on where the
// slab stood (docs/spikes/knobs-lighting.md). The room is repainted and
// baked whenever the picture changes, at most ROOM_BAKES_PER_SECOND; a
// still picture — power down, no knob moving — costs nothing.
//
// Ownership: useBakedEnvironment bakes, assigns and frees the
// environment; this module paints the room and says when it changed.

import { useMemo, useState, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { useBakedEnvironment } from '@petepetrash/munari/advanced'
import { artClock } from './knobsArtClock'
import { artHeight } from './knobsDock'
import {
  artPlacement,
  type EnvPixel,
  parseArtPoints,
  pathBounds,
  projectArtPolygon,
  projectViewportOutline,
  ROOM_SAMPLE,
  roomCover,
  roomLight,
  solidAngleField,
} from './knobsEnvironment'
import { SLAB_DEPTH } from './knobsGeometry'
import { generateArt, knobsValues } from './knobsLaw'
import type { PanelViewportState } from './knobsPanelMotion'
import { knobsTuning } from './knobsTuning'

/** Where the art's emitters stand in depth: AT the artwork, behind the
 *  slab's back face. Two parallel planes facing the viewer cannot light
 *  each other's faces — so the glints rake the slab's rim and the
 *  hardware's silhouettes, and never dance on the captured face. */
export const ART_LIGHT_Z = -(SLAB_DEPTH + 34)

const ENV_W = 256
const ENV_H = 128
/** Three filtered the 256-wide room at faces of a quarter its width, and
 *  the bake keeps that size. */
const ENVIRONMENT_FACE_SIZE = 64

/** A reflection blurred by roughness does not need 120 refreshes a
 *  second. 20 a second tracks the orbit invisibly in the metal and hands
 *  back the frame budget the every-frame passes were spending (the clock
 *  is in the key, so "picture changed" is every frame). */
const ROOM_BAKES_PER_SECOND = 20

/** Where the picture stands for the room's purposes: the same standoff
 *  behind the slab its emitters use, so "where the artwork is" is one
 *  number in this scene rather than two that can drift apart. */
const ART_ENV_DEPTH = -ART_LIGHT_Z

/** Lay a projected outline into the context as a closed path. Reports
 *  whether there is a path at all: a degenerate polygon must not leave
 *  the PREVIOUS path standing for a clip or a fill. */
function tracePath(ctx: CanvasRenderingContext2D, pts: readonly EnvPixel[]): boolean {
  if (pts.length < 3) return false
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.closePath()
  return true
}

/** What one mounted ArtEnvironment holds for its lifetime. */
interface EnvRig {
  /** The equirect the room is painted into. */
  ctx: CanvasRenderingContext2D
  tex: THREE.CanvasTexture
  /** The picture's own frame, sampled for the color it spills. */
  room: CanvasRenderingContext2D
  /** The pose the room was last asked to show. */
  key: string
  /** Bakes so far; browser probes read it from the environment's `userData.generation`. */
  bakes: number
}

function createRig(): EnvRig {
  const canvas = document.createElement('canvas')
  canvas.width = ENV_W
  canvas.height = ENV_H
  // CPU storage: Chrome uploads a GPU-backed 2D canvas by reading it back
  // behind every queued GPU frame, and this room uploads before each live
  // bake (decisions.md #74).
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const tex = new THREE.CanvasTexture(canvas)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  // The picture, flat, in its own frame. WHAT color it spills is a
  // question about flux, and flux goes with area — so it is asked
  // here, where a blade counts for the size it is. HOW MUCH of the
  // room it fills is solid angle, and that one is now geometry
  // (silhouetteCover): the equirect must never be read back.
  const sample = document.createElement('canvas')
  sample.width = ROOM_SAMPLE
  sample.height = ROOM_SAMPLE
  const room = sample.getContext('2d', { willReadFrequently: true })
  if (!ctx || !room) throw new Error('Knobs needs 2D canvas contexts for its art environment')
  return { ctx, tex, room, key: '', bakes: 0 }
}

interface RoomSize {
  readonly width: number
  readonly height: number
}

function roomKey(size: RoomSize, artH: number): string {
  const v = knobsValues
  return `${artClock.drift}|${artClock.lit.toFixed(2)}|${v.hue}|${v.palette}|${v.chroma}|${v.layers}|${v.complexity}|${v.spread}|${v.mirror}|${size.width}x${size.height}x${artH}|${knobsTuning.envArt}|${knobsTuning.envRoom}|${knobsTuning.envSky}`
}

function paintRoom(rig: EnvRig, size: RoomSize, artH: number, field: Float32Array): void {
  const art = generateArt(knobsValues, artClock.drift)
  const { ctx } = rig
  const W = ENV_W
  const H = ENV_H
  // The page's own letterbox: the SVG's −100..100 box fitted into the
  // art's box. World px per art unit.
  const placement = artPlacement(size.width, size.height, artH)
  const { scale } = placement

  // The picture first, alone on a clear sphere, so the room can be
  // measured from it and then laid in UNDERNEATH — one pass, no
  // feedback loop between the two.
  //
  // It goes where it is: a plane ART_ENV_DEPTH px behind the slab,
  // projected through the same equirect mapping the shader samples
  // with, clipped to the page's own silhouette. A window, not a wall —
  // and never on the viewer's side of the room.
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, W, H)
  const gain = Math.max(knobsTuning.envArt, 0)
  const outline = projectViewportOutline(size.width, size.height, ART_ENV_DEPTH, W, H)
  if (gain > 0 && tracePath(ctx, outline)) {
    ctx.save()
    ctx.clip()
    const b = pathBounds(outline)
    const bg = ctx.createLinearGradient(0, b.minY, 0, b.maxY)
    bg.addColorStop(0, art.backdropFrom)
    bg.addColorStop(1, art.backdropTo)
    ctx.globalAlpha = Math.min(gain, 1)
    ctx.fillStyle = bg
    ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
    for (const layer of art.layers) {
      const path = projectArtPolygon(
        parseArtPoints(layer.points),
        placement,
        ART_ENV_DEPTH,
        W,
        H,
      )
      if (!tracePath(ctx, path)) continue
      ctx.globalAlpha = Math.min(layer.opacity * gain, 1)
      ctx.fillStyle = layer.fill
      ctx.fill()
    }
    ctx.restore()
  }
  ctx.globalAlpha = 1

  // What the picture has done to everything else. A screen this bright
  // in a dark room does not leave the room dark: it paints the walls,
  // and the walls light the panel's FRONT — which is the only way a
  // picture standing BEHIND the slab can reach a face that points at
  // the viewer. So the room is the artwork's own average, dimmed to a
  // bounce. An average, not an image: it is the same in every
  // direction, so it cannot change when the slab moves. That is the
  // whole difference between light and the lie this replaced.
  //
  // The average is asked in TWO spaces, because it is two questions.
  const { room } = rig
  // What color that light is — flux, which goes with area. Asked of a
  // flat copy of the picture in its own frame, because the equirect
  // magnifies the middle 3.3x and the bounce came out the color of the
  // center (knobsEnvironment.test.ts pins the measurement).
  room.setTransform(1, 0, 0, 1, 0, 0)
  room.clearRect(0, 0, ROOM_SAMPLE, ROOM_SAMPLE)
  if (gain > 0) {
    const halfW = size.width / 2 / scale
    const halfH = size.height / 2 / scale
    // The page's centre in art units, y down from the art's centre.
    const pageMid = placement.centerY / scale
    // Art units in, room texels out. A uniform squash of the page into
    // a square costs nothing here: it scales every area alike, so the
    // shares this average is built on survive it.
    room.setTransform(
      (ROOM_SAMPLE / size.width) * scale,
      0,
      0,
      (ROOM_SAMPLE / size.height) * scale,
      ROOM_SAMPLE / 2,
      ROOM_SAMPLE / 2 - (ROOM_SAMPLE / size.height) * placement.centerY,
    )
    const flat = room.createLinearGradient(0, pageMid - halfH, 0, pageMid + halfH)
    flat.addColorStop(0, art.backdropFrom)
    flat.addColorStop(1, art.backdropTo)
    room.globalAlpha = Math.min(gain, 1)
    room.fillStyle = flat
    room.fillRect(-halfW, pageMid - halfH, halfW * 2, halfH * 2)
    for (const layer of art.layers) {
      const pts = parseArtPoints(layer.points)
      if (pts.length < 3) continue
      room.beginPath()
      room.moveTo(pts[0][0], pts[0][1])
      for (let i = 1; i < pts.length; i++) room.lineTo(pts[i][0], pts[i][1])
      room.closePath()
      room.globalAlpha = Math.min(layer.opacity * gain, 1)
      room.fillStyle = layer.fill
      room.fill()
    }
    room.globalAlpha = 1
  }
  const flatPx = room.getImageData(0, 0, ROOM_SAMPLE, ROOM_SAMPLE).data
  const spill = roomLight(flatPx)
  // How much of the surroundings is lit picture — solid angle, times
  // how solidly the picture is painted. Both without touching the
  // equirect: reading one pixel back off a canvas that also feeds a
  // texture made the CPU wait for the GPU, and that wait was every
  // long frame the scene had.
  const cover = roomCover(flatPx, field)
  const bounce = Math.max(knobsTuning.envRoom, 0) * cover
  // A dark room is not a deleted one: a floor survives a dead picture.
  const ROOM_FLOOR = 4
  const chan = (c: number) => Math.min(255, Math.round(ROOM_FLOOR + c * 255 * bounce))
  ctx.globalCompositeOperation = 'destination-over'
  // A soft neutral overhead, so bare metal always keeps one white
  // glint even when the art runs dark — behind the picture, because
  // where both claim a direction, what you see is the picture.
  const sky = Math.min(Math.max(knobsTuning.envSky, 0), 1)
  const ceiling = ctx.createLinearGradient(0, 0, 0, H * 0.2)
  ceiling.addColorStop(0, `rgba(255,255,255,${sky.toFixed(3)})`)
  ceiling.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = ceiling
  ctx.fillRect(0, 0, W, H * 0.2)
  ctx.fillStyle = `rgb(${chan(spill.r)}, ${chan(spill.g)}, ${chan(spill.b)})`
  ctx.fillRect(0, 0, W, H)
  ctx.globalCompositeOperation = 'source-over'
  // The blackout: a dead picture stops filling the room. The same
  // `lit` that darkens the page darkens what the metal reflects.
  if (artClock.lit < 0.999) {
    ctx.fillStyle = `rgba(0, 0, 0, ${(0.94 * (1 - artClock.lit)).toFixed(3)})`
    ctx.fillRect(0, 0, W, H)
  }

  rig.tex.needsUpdate = true
}

export function ArtEnvironment({ viewport }: { viewport: RefObject<PanelViewportState> }) {
  const size = useThree((s) => s.size)
  const [rig] = useState(createRig)
  // The art's box: the whole window, or the room above a panel under it.
  const artH = () => artHeight(size.width, size.height, viewport.current.panelHeight)

  // Solid angle per flat texel. Depends on the page and the art plane's
  // depth alone, so it is built on resize, not per refresh.
  const field = useMemo(
    () => solidAngleField(size.width, size.height, ART_ENV_DEPTH),
    [size.width, size.height],
  )

  const { markChanged } = useBakedEnvironment(
    { kind: 'equirect', texture: rig.tex },
    {
      faceSize: ENVIRONMENT_FACE_SIZE,
      live: { maxBakesPerSecond: ROOM_BAKES_PER_SECOND },
      beforeBake: () => paintRoom(rig, size, artH(), field),
      afterBake: (texture) => {
        texture.userData.generation = ++rig.bakes
      },
      onSourceReleased: () => rig.tex.dispose(),
    },
  )

  useFrame(() => {
    const key = roomKey(size, artH())
    if (key === rig.key) return
    rig.key = key
    markChanged()
  })

  return null
}
