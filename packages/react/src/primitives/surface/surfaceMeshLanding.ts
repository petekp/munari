// Mesh landing — which crossing Surfaces a three.js SurfaceCanvas draw lets write color.
//
// The law is `landingWithheld` (@munari/core, decisions.md #111; #122 says how this
// binding applies it): a Surface that still shows its page copy and could draw color
// waits while it would hide the page copy of an overlapping Surface stacked above it,
// or, when it reads the backdrop, while an overlapping Surface below it has not landed.
// With this pass off, Back Card covered Front Card's page copy before Front Card landed
// in 8 of 8 switches of probe:lift-cover's root-late-front stress (m2, 2026-12-11).
//
// A withheld presenter draws write-free, as a warm-up does, so its draw cannot release
// the page and its page copy keeps showing (decisions.md #25).
//
// Ownership: SurfaceMesh registers one `MeshLanding` per presenter and reads its
// `withheld` flag when it borrows write flags. SurfaceCanvas runs
// `withholdMeshLandings` once per canvas draw, after the compiler's hold, so a
// presenter whose pipelines are not built counts as one that cannot land yet, and
// passes it the materials read before the hold, which the ranking reads. SurfaceRoot
// holds a withheld Surface's ramp at its next tick.

import { useEffect, useMemo, type RefObject } from 'react'
import { Frustum, Group, Matrix4, MeshPhysicalMaterial, Sphere, Vector4, type Camera, type Material, type Mesh, type Object3D } from 'three'
import { MeshPhysicalNodeMaterial, NodeMaterial } from 'three/webgpu'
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

const materialsOf = (mesh: Mesh): readonly Material[] => (Array.isArray(mesh.material) ? mesh.material : [mesh.material])

/** Each presenter's own materials, read before the compiler's hold swaps in stand-ins. */
export type AuthoredMaterials = ReadonlyMap<Mesh, readonly Material[]>

export function authoredMaterials(landings: readonly MeshLanding[]): AuthoredMaterials {
  const authored = new Map<Mesh, readonly Material[]>()
  for (const landing of landings) {
    const mesh = landing.mesh()
    if (mesh) authored.set(mesh, materialsOf(mesh))
  }
  return authored
}

// The materials three's render list sends to its transparent list for reading what
// was drawn behind them (RenderList.push, three r186).
function samplesBackdrop(material: Material): boolean {
  const transmits = (material instanceof MeshPhysicalMaterial || material instanceof MeshPhysicalNodeMaterial) && material.transmission > 0
  const transmissionNode = material instanceof MeshPhysicalNodeMaterial && material.transmissionNode?.isNode === true
  const backdropNode = material instanceof NodeMaterial && material.backdropNode?.isNode === true
  return transmits || transmissionNode || backdropNode
}

const readsBackdrop = (materials: readonly Material[]): boolean => materials.some(one => markedReadsBackdrop(one) || samplesBackdrop(one))
const drawnTransparent = (materials: readonly Material[]): boolean => materials.some(one => one.transparent || samplesBackdrop(one))

// After the compiler's hold, a mesh it held back carries an invisible material. Three
// also skips a mesh outside the camera's frustum (Renderer._projectObject, r186).
function drawsOnThisDraw(mesh: Mesh, camera: Camera, frustum: Frustum): boolean {
  for (let object: Object3D | null = mesh; object; object = object.parent) {
    if (!object.visible) return false
  }
  const inView = !mesh.frustumCulled || frustum.intersectsObject(mesh)
  return inView && mesh.layers.test(camera.layers) && materialsOf(mesh).some(material => material.visible)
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

// The renderOrder of the nearest Group above the mesh that the camera's layers see,
// which three sorts by before the mesh's own renderOrder.
function groupOrder(mesh: Mesh, camera: Camera): number {
  for (let object = mesh.parent; object; object = object.parent) {
    if (object instanceof Group && object.layers.test(camera.layers)) return object.renderOrder
  }
  return 0
}

function depthOf(mesh: Mesh, projectScreen: Matrix4): number {
  const { geometry } = mesh
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  const center = (geometry.boundingSphere ?? new Sphere()).center.clone()
  return center.applyMatrix4(mesh.matrixWorld).applyMatrix4(projectScreen).z
}

// Three's render order (Renderer._projectObject and RenderList, three r186): the opaque
// list before the transparent one, each by group order, then renderOrder, then depth,
// nearest first for opaque and farthest first for transparent.
function drawOrder(a: Mesh, b: Mesh, own: (mesh: Mesh) => readonly Material[], camera: Camera, projectScreen: Matrix4): number {
  const ta = drawnTransparent(own(a))
  if (ta !== drawnTransparent(own(b))) return ta ? 1 : -1
  const ga = groupOrder(a, camera)
  const gb = groupOrder(b, camera)
  if (ga !== gb) return ga - gb
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  const za = depthOf(a, projectScreen)
  const zb = depthOf(b, projectScreen)
  if (za !== zb) return ta ? zb - za : za - zb
  return a.id - b.id
}

// Which of two overlapping meshes ends on top: the later draw, unless it tests depth
// that the earlier one wrote, and then the nearer one; at equal depth three's default
// LessEqual test lets the later draw through. Positive when `a` ends on top.
function stacking(a: Mesh, b: Mesh, own: (mesh: Mesh) => readonly Material[], camera: Camera, projectScreen: Matrix4): number {
  const aFirst = drawOrder(a, b, own, camera, projectScreen) < 0
  const [first, second] = aFirst ? [a, b] : [b, a]
  const depthDecides = own(first).some(one => one.depthWrite) && own(second).some(one => one.depthTest)
  const firstOnTop = depthDecides && depthOf(first, projectScreen) < depthOf(second, projectScreen)
  return firstOnTop === aFirst ? 1 : -1
}

/**
 * Sets `withheld` on every registered presenter in `scene` for this canvas draw, and
 * starts or clears each one's wait clock. A lifting presenter in another scene keeps
 * both until its bound, so a draw of a scene that holds no presenter, such as a HUD
 * drawn after the main scene, ends no wait, and a presenter that leaves the canvas's
 * scenes mid-wait is not withheld past the bound.
 */
export function withholdMeshLandings(landings: readonly MeshLanding[], scene: Object3D, camera: Camera, canvas: HTMLCanvasElement, now: number, authored: AuthoredMaterials): void {
  const live: { landing: MeshLanding; mesh: Mesh }[] = []
  for (const landing of landings) {
    const mesh = landing.mesh()
    if (!mesh || !landing.lifting()) {
      landing.withheld = false
      landing.waitSince = null
    } else if (surfaceBelongsToScene(mesh, scene)) {
      landing.withheld = false
      live.push({ landing, mesh })
    } else if (landing.waitSince !== null && now - landing.waitSince >= LANDING_WAIT_MS) landing.withheld = false
  }
  if (live.length < 2) {
    for (const { landing } of live) landing.waitSince = null
    return
  }
  const canvasBox = canvas.getBoundingClientRect()
  const projectScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const frustum = new Frustum().setFromProjectionMatrix(projectScreen, camera.coordinateSystem, camera.reversedDepth)
  const own = (mesh: Mesh) => authored.get(mesh) ?? materialsOf(mesh)
  const rank = new Map([...live].sort((a, b) => stacking(a.mesh, b.mesh, own, camera, projectScreen)).map((entry, position) => [entry, position]))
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
      canLand: drawsOnThisDraw(mesh, camera, frustum) && landing.writesColor(),
      readsBackdrop: readsBackdrop(own(mesh)),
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
  useEffect(() => {
    if (!host) return
    const unregister = host.registerLanding(landing)
    return () => {
      unregister()
      landing.withheld = false
      landing.waitSince = null
    }
  }, [host, landing])
  return landing
}
