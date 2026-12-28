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
// `withheld` flag when it borrows write flags. SurfaceRoot registers a page hold for
// the parts of its Surface that have no mounted presenter. SurfaceCanvas runs
// `withholdMeshLandings` once per canvas draw, after the compiler's hold, so a
// presenter whose pipelines are not built counts as one that cannot land yet, and
// passes it the materials read before the hold, which the ranking reads. SurfaceRoot
// holds a withheld Surface's ramp at its next tick.

import { useEffect, useMemo, type RefObject } from 'react'
import { Frustum, Group, Matrix4, MeshPhysicalMaterial, Sphere, Vector3, Vector4, type Box3, type Camera, type Material, type Mesh, type Object3D } from 'three'
import { MeshPhysicalNodeMaterial, NodeMaterial } from 'three/webgpu'
import { LANDING_WAIT_MS, landingGroupUnready, landingWithheld, projectedCover, type ClipCorner, type LandingCandidate, type LandingRect } from '@munari/core'
import { surfaceBelongsToScene } from './surfaceFrame'
import { markedReadsBackdrop } from './surfaceBackdropReaders'
import { isShown } from './surfaceCulling'
import { useLatest } from '../useLatest'
import { pageBoxOf, type SurfacePartPublication } from './surfaceSourceRuntime'
import type { SurfaceStore } from './surfaceHandle'
import type { SurfaceHost, SurfacePageHold } from './surfaceHostTypes'

/** One presenter as the landing law reads it. */
export interface MeshLanding {
  readonly mesh: () => Mesh | null
  /** The Surface the presenter draws; presenters of one Surface land together. */
  readonly surface: object
  /** The Surface asked for the canvas and its page copy still shows. */
  readonly lifting: () => boolean
  /** The presenter's next draw would write color if the law let it. */
  readonly writesColor: () => boolean
  /** The presenter's material cannot be built, so it never lands and no Surface waits for it. */
  readonly failed: () => boolean
  readonly pageBox: () => Element | null | undefined
  /** Whether the law holds this presenter's color back on the current draw. */
  withheld: boolean
  /**
   * Whether this canvas draw keeps the presenter write-free: the law holds it back, or it
   * could not land when the pass ran. Readiness read later in the same draw, such as a
   * raster that turns ready, must not let one presenter of a Surface write while the pass
   * withheld another (decisions.md #122).
   */
  drawWriteFree: boolean
  /** When the law first withheld the presenter while every presenter of its Surface could land, or null while it is not waiting or one of them cannot land. */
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
  if (!isShown(mesh)) return false
  const inView = !mesh.frustumCulled || frustum.intersectsObject(mesh)
  return inView && mesh.layers.test(camera.layers) && materialsOf(mesh).some(material => material.visible)
}

// The part of the canvas inside the window, in canvas CSS pixels, or null when the window
// shows none of it. The law compares only what the window shows: a canvas can reach past
// it, and a cover there hides a page copy no one sees, as on the /gpu binding
// (decisions.md #111).
function shownArea(canvasBox: DOMRect): LandingRect | null {
  return within({ left: 0, top: 0, right: canvasBox.width, bottom: canvasBox.height }, {
    left: -canvasBox.left,
    top: -canvasBox.top,
    right: window.innerWidth - canvasBox.left,
    bottom: window.innerHeight - canvasBox.top,
  })
}

function within(box: LandingRect, area: LandingRect): LandingRect | null {
  const clipped = { left: Math.max(area.left, box.left), top: Math.max(area.top, box.top), right: Math.min(area.right, box.right), bottom: Math.min(area.bottom, box.bottom) }
  return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null
}

function pageBoxIn(element: Element | null | undefined, canvasBox: DOMRect, shown: LandingRect): LandingRect | null {
  const page = element?.getBoundingClientRect()
  if (!page) return null
  return within({ left: page.left - canvasBox.left, top: page.top - canvasBox.top, right: page.right - canvasBox.left, bottom: page.bottom - canvasBox.top }, shown)
}

/** The area `box` covers through `projection`, in CSS pixels of a canvas `width` by `height`. */
export function boxCover(box: Box3, projection: Matrix4, width: number, height: number): LandingRect | null {
  const corners: ClipCorner[] = []
  for (let i = 0; i < 8; i++) {
    const corner = new Vector4(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z, 1).applyMatrix4(projection)
    corners.push([corner.x, corner.y, corner.w])
  }
  return projectedCover(corners, width, height)
}

/** The area the geometry's bounding box covers through `projectScreen`. */
export function meshCover(mesh: Mesh, projectScreen: Matrix4, width: number, height: number): LandingRect | null {
  const { geometry } = mesh
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  return geometry.boundingBox && boxCover(geometry.boundingBox, new Matrix4().multiplyMatrices(projectScreen, mesh.matrixWorld), width, height)
}

function coverOf(mesh: Mesh, projectScreen: Matrix4, width: number, height: number, shown: LandingRect): LandingRect | null {
  const cover = meshCover(mesh, projectScreen, width, height)
  return cover && within(cover, shown)
}

function centerOf(mesh: Mesh): Vector3 {
  const { geometry } = mesh
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  return (geometry.boundingSphere ?? new Sphere()).center.clone().applyMatrix4(mesh.matrixWorld)
}

// Three's sort key: the bounding sphere's center in clip space, before the divide by w
// (Renderer._projectObject, three r186).
function sortDepthOf(mesh: Mesh, projectScreen: Matrix4): number {
  const center = centerOf(mesh)
  return new Vector4(center.x, center.y, center.z, 1).applyMatrix4(projectScreen).z
}

// How far in front of the camera the center lies. The depth test keeps the nearer
// fragment with a standard or a reversed depth buffer, and projected depth runs the other
// way under a reversed one.
function distanceOf(mesh: Mesh, camera: Camera): number {
  return -centerOf(mesh).applyMatrix4(camera.matrixWorldInverse).z
}

// The renderOrder of the nearest Group above the mesh that the camera's layers see,
// which three sorts by before the mesh's own renderOrder.
function groupOrder(mesh: Mesh, camera: Camera): number {
  for (let object = mesh.parent; object; object = object.parent) {
    if (object instanceof Group && object.layers.test(camera.layers)) return object.renderOrder
  }
  return 0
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
  const za = sortDepthOf(a, projectScreen)
  const zb = sortDepthOf(b, projectScreen)
  if (za !== zb) return ta ? zb - za : za - zb
  return a.id - b.id
}

// Which of two overlapping meshes ends on top: the later draw, unless it tests depth
// that the earlier one wrote, and then the one whose center is nearer; at equal distance
// three's default LessEqual test lets the later draw through. Two meshes that intersect
// each show in front where they are nearer; the law treats the one with the nearer
// center as on top of the other everywhere. Positive when `a` ends on top.
function stacking(a: Mesh, b: Mesh, own: (mesh: Mesh) => readonly Material[], camera: Camera, projectScreen: Matrix4): number {
  const aFirst = drawOrder(a, b, own, camera, projectScreen) < 0
  const [first, second] = aFirst ? [a, b] : [b, a]
  const depthDecides = own(first).some(one => one.depthWrite) && own(second).some(one => one.depthTest)
  const firstOnTop = depthDecides && distanceOf(first, camera) < distanceOf(second, camera)
  return firstOnTop === aFirst ? 1 : -1
}

/**
 * Sets `withheld` on every registered presenter in `scene` for this canvas draw, and
 * starts or clears each one's wait clock. A lifting presenter in another scene keeps
 * both until its bound, so a draw of a scene that holds no presenter, such as a HUD
 * drawn after the main scene, ends no wait, and a presenter that leaves the canvas's
 * scenes mid-wait is not withheld past the bound. Each part in `holds`, and each
 * lifting presenter whose mesh has not mounted, shows its page copy and draws nothing,
 * so it cannot land, and it ranks above every presenter because where it will draw is
 * unknown until it does.
 */
export function withholdMeshLandings(landings: readonly MeshLanding[], holds: readonly SurfacePageHold[], scene: Object3D, camera: Camera, canvas: HTMLCanvasElement, now: number, authored: AuthoredMaterials): void {
  const live: { landing: MeshLanding; mesh: Mesh }[] = []
  const unmounted: { surface: object; pageBox: Element | null | undefined }[] = []
  for (const landing of landings) {
    const mesh = landing.mesh()
    const lifting = landing.lifting() && !landing.failed()
    if (!mesh || !lifting) {
      landing.withheld = false
      landing.waitSince = null
      if (lifting) unmounted.push({ surface: landing.surface, pageBox: landing.pageBox() })
    } else if (surfaceBelongsToScene(mesh, scene)) {
      landing.withheld = false
      live.push({ landing, mesh })
    } else if (landing.waitSince !== null && now - landing.waitSince >= LANDING_WAIT_MS) landing.withheld = false
    landing.drawWriteFree = landing.withheld
  }
  const held = live.length > 0 ? [...unmounted, ...holds.flatMap(hold => hold.parts().map(part => ({ surface: hold.surface, pageBox: pageBoxOf(part) })))] : []
  const alone = live.length + held.length < 2
  const canvasBox = alone ? null : canvas.getBoundingClientRect()
  const shown = canvasBox && shownArea(canvasBox)
  if (!canvasBox || !shown) {
    for (const { landing } of live) landing.waitSince = null
    return
  }
  const projectScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const frustum = new Frustum().setFromProjectionMatrix(projectScreen, camera.coordinateSystem, camera.reversedDepth)
  const own = (mesh: Mesh) => authored.get(mesh) ?? materialsOf(mesh)
  const groups = new Map<object, number>()
  for (const { surface } of [...live.map(({ landing }) => landing), ...held]) if (!groups.has(surface)) groups.set(surface, groups.size)
  const drawn = live.map(({ landing, mesh }): LandingCandidate => ({
    canLand: drawsOnThisDraw(mesh, camera, frustum) && landing.writesColor(),
    readsBackdrop: readsBackdrop(own(mesh)),
    cover: coverOf(mesh, projectScreen, canvasBox.width, canvasBox.height, shown),
    pageBox: pageBoxIn(landing.pageBox(), canvasBox, shown),
    waitedMs: landing.waitSince === null ? 0 : now - landing.waitSince,
    group: groups.get(landing.surface),
  }))
  const waiting = held.map(({ surface, pageBox }): LandingCandidate => ({
    canLand: false,
    readsBackdrop: false,
    cover: null,
    pageBox: pageBoxIn(pageBox, canvasBox, shown),
    waitedMs: 0,
    group: groups.get(surface),
  }))
  const candidates = [...drawn, ...waiting]
  const above = (i: number, j: number) => {
    const a = live[i]
    const b = live[j]
    if (!a || !b) return !a && Boolean(b)
    return stacking(a.mesh, b.mesh, own, camera, projectScreen) > 0
  }
  landingWithheld(candidates, above, LANDING_WAIT_MS).forEach((withheld, i) => {
    const landing = live[i]?.landing
    const candidate = candidates[i]
    if (!landing || !candidate) return
    landing.withheld = withheld
    landing.drawWriteFree = withheld || !candidate.canLand
    if (landingGroupUnready(candidates, candidate)) landing.waitSince = null
    else if (withheld) landing.waitSince ??= now
    else if (candidate.canLand) landing.waitSince = null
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
  materialFailed: RefObject<boolean>,
  host: SurfaceHost | null,
): MeshLanding {
  const partRef = useLatest(part)
  const landing = useMemo<MeshLanding>(() => ({
    mesh: () => meshRef.current,
    surface: store,
    lifting: () => store.holdsPage() && store.getState().requested === 'canvas',
    writesColor: () => store.canvasPresents() && (store.canvasHearsPointer() || paintReady.current()),
    failed: () => materialFailed.current,
    pageBox: () => pageBoxOf(partRef.current),
    withheld: false,
    drawWriteFree: false,
    waitSince: null,
  }), [store, meshRef, paintReady, materialFailed, partRef])
  useEffect(() => {
    if (!host) return
    const unregister = host.registerLanding(landing)
    return () => {
      unregister()
      landing.withheld = false
      landing.drawWriteFree = false
      landing.waitSince = null
    }
  }, [host, landing])
  return landing
}
