// Mesh landing — which crossing Surfaces a three.js SurfaceCanvas draw lets write color.
//
// The law is `landingWithheld` (@munari/core, decisions.md #111): a Surface that still
// shows its page copy and could draw color waits while it would hide the page copy of
// an overlapping Surface stacked above it, or, when it reads the backdrop, while an
// overlapping Surface below it has not landed. On the root fixture, with Front Card
// drawn by a physical transmission material and Back Card by the default one, Back Card
// covered Front Card's page copy on 1 of 16 cold switches before this pass existed
// (probe:lift-cover BINDING=root FRONT=physical, m2, 2026-12-11).
//
// A withheld presenter draws write-free, as a warm-up does, so its draw cannot release
// the page and its page copy keeps showing (decisions.md #25).
//
// Ownership: SurfaceMesh registers one `MeshLanding` per presenter and reads its
// `withheld` flag when it borrows write flags. SurfaceCanvas runs
// `withholdMeshLandings` once per canvas draw, after the compiler's hold, so a
// presenter whose pipelines are not built counts as one that cannot land yet.

import { useEffect, useMemo, type RefObject } from 'react'
import { Matrix4, MeshPhysicalMaterial, Vector3, Vector4, type Camera, type Material, type Mesh, type Object3D } from 'three'
import { MeshPhysicalNodeMaterial } from 'three/webgpu'
import { LANDING_WAIT_MS, landingWithheld, type LandingCandidate, type LandingRect } from '@munari/core'
import { surfaceBelongsToScene } from './surfaceFrame'
import { markedReadsBackdrop } from './surfaceBackdropReaders'
import { useLatest } from '../useLatest'
import { pageBoxOf, type SurfacePartPublication } from './surfaceSourceRuntime'
import type { SurfaceStore } from './surfaceHandle'
import type { SurfaceHost } from './surfaceHostTypes'

/** One presenter as the landing law reads it. */
export interface MeshLanding {
  readonly mesh: () => Mesh | null
  /** The Surface the presenter draws; presenters of one Surface land together. */
  readonly surface: object
  /** The Surface asked for the canvas and its page copy still shows. */
  readonly lifting: () => boolean
  /** The presenter's next draw would write color if the law let it. */
  readonly writesColor: () => boolean
  readonly pageBox: () => Element | null | undefined
  /** Whether the law holds this presenter's color back on the current draw. */
  withheld: boolean
  /** When the law first withheld the presenter, or null while it is not waiting. */
  waitSince: number | null
}

function readsBackdrop(material: Material | Material[]): boolean {
  return (Array.isArray(material) ? material : [material]).some(one =>
    markedReadsBackdrop(one) || ((one instanceof MeshPhysicalMaterial || one instanceof MeshPhysicalNodeMaterial) && one.transmission > 0))
}

// After the compiler's hold, a mesh it held back carries an invisible material.
function drawsOnThisDraw(mesh: Mesh, camera: Camera): boolean {
  for (let object: Object3D | null = mesh; object; object = object.parent) {
    if (!object.visible) return false
  }
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  return mesh.layers.test(camera.layers) && materials.some(material => material.visible)
}

function onCanvas(box: LandingRect, width: number, height: number): LandingRect | null {
  const clipped = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(width, box.right), bottom: Math.min(height, box.bottom) }
  return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null
}

// The canvas area the geometry's bounding box covers, in canvas CSS pixels.
function coverOf(mesh: Mesh, projectScreen: Matrix4, width: number, height: number): LandingRect | null {
  const { geometry } = mesh
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) return null
  const modelViewProjection = new Matrix4().multiplyMatrices(projectScreen, mesh.matrixWorld)
  const corner = new Vector4()
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    corner.set(x, y, z, 1).applyMatrix4(modelViewProjection)
    if (corner.w <= 0) return onCanvas({ left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }, width, height)
    const px = (corner.x / corner.w + 1) * 0.5 * width
    const py = (1 - corner.y / corner.w) * 0.5 * height
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
  }
  return onCanvas({ left, top, right, bottom }, width, height)
}

// Three draws opaque objects before transparent ones, each list by renderOrder, the
// opaque list nearest first and the transparent list farthest first.
function drawOrder(a: Mesh, b: Mesh, projectScreen: Matrix4): number {
  const transparent = (mesh: Mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some(material => material.transparent)
  const ta = transparent(a)
  if (ta !== transparent(b)) return ta ? 1 : -1
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  const za = new Vector3().setFromMatrixPosition(a.matrixWorld).applyMatrix4(projectScreen).z
  const zb = new Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(projectScreen).z
  if (za !== zb) return ta ? zb - za : za - zb
  return a.id - b.id
}

/**
 * Sets `withheld` on every registered presenter for this draw of `scene`, and
 * starts or clears each one's wait clock.
 */
export function withholdMeshLandings(landings: readonly MeshLanding[], scene: Object3D, camera: Camera, canvas: HTMLCanvasElement, now: number): void {
  const live: { landing: MeshLanding; mesh: Mesh }[] = []
  for (const landing of landings) {
    landing.withheld = false
    const mesh = landing.mesh()
    if (mesh && landing.lifting() && surfaceBelongsToScene(mesh, scene)) live.push({ landing, mesh })
    else landing.waitSince = null
  }
  if (live.length < 2) {
    for (const { landing } of live) landing.waitSince = null
    return
  }
  const canvasBox = canvas.getBoundingClientRect()
  const projectScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const rank = new Map([...live].sort((a, b) => drawOrder(a.mesh, b.mesh, projectScreen)).map((entry, position) => [entry, position]))
  const groups = new Map<object, number>()
  const candidates = live.map((entry, i): LandingCandidate => {
    const { landing, mesh } = entry
    const page = landing.pageBox()?.getBoundingClientRect()
    const pageBox = page
      ? onCanvas({ left: page.left - canvasBox.left, top: page.top - canvasBox.top, right: page.right - canvasBox.left, bottom: page.bottom - canvasBox.top }, canvasBox.width, canvasBox.height)
      : null
    if (!groups.has(landing.surface)) groups.set(landing.surface, groups.size)
    return {
      rank: rank.get(entry) ?? i,
      canLand: drawsOnThisDraw(mesh, camera) && landing.writesColor(),
      readsBackdrop: readsBackdrop(mesh.material),
      cover: coverOf(mesh, projectScreen, canvasBox.width, canvasBox.height),
      pageBox,
      waitedMs: landing.waitSince === null ? 0 : now - landing.waitSince,
      group: groups.get(landing.surface),
    }
  })
  landingWithheld(candidates, LANDING_WAIT_MS).forEach((held, i) => {
    const landing = live[i]?.landing
    if (!landing) return
    landing.withheld = held
    if (held) landing.waitSince ??= now
    else if (candidates[i]?.canLand) landing.waitSince = null
  })
}

/**
 * Enters a presenter in its canvas's landing pass while it is mounted and returns its
 * landing. `host` is null for a presenter the pass leaves out, such as a manual one.
 */
export function useMeshLanding(
  store: SurfaceStore,
  meshRef: RefObject<Mesh | null>,
  part: SurfacePartPublication | null,
  paintReady: RefObject<() => boolean>,
  host: SurfaceHost | null,
): MeshLanding {
  const partRef = useLatest(part)
  const landing = useMemo<MeshLanding>(() => ({
    mesh: () => meshRef.current,
    surface: store,
    lifting: () => store.holdsPage() && store.getState().requested === 'canvas',
    writesColor: () => store.canvasPresents() && (store.canvasHearsPointer() || paintReady.current()),
    pageBox: () => pageBoxOf(partRef.current),
    withheld: false,
    waitSince: null,
  }), [store, meshRef, paintReady, partRef])
  useEffect(() => host?.registerLanding(landing), [host, landing])
  return landing
}
