// Per-frame WebGPU Surface tick helper — builds SurfaceFrameContext, runs
// user `onFrame`, updates pixel-snapped MVP matrices, and emits the draw item.
//
// Ownership: `@petepetrash/munari/gpu` (`Surface.tsx` delegates `tick()` here).

import {
  captureWaitOver,
  crossingDraws,
  crossingFrame,
  crossingProgress,
  readinessSettled,
  type CrossingState,
  type DomTextureSource,
  type LandingRect,
} from '@munari/core'
import {
  buildWorldAndMvp,
  coincidesWith,
  computeBasePose,
  computeBleedUvRect,
  isManifestMaterial,
  storeUploadsMips,
  type SurfacePose,
} from './surfaceDom'
import { applyStorePixelSnap, snapStorePose, storeContent } from './surfacePixelSnap'
import { changesOnScroll } from './canvasCamera'
import { culledOffCanvas, heldCover } from './surfaceCanvasCover'
import { edgeLightDraws } from './surfaceEdgeLight'
import { landingPageBox, landingShown } from './surfaceLanding'
import type { RevealSection } from './surfaceRevealContext'
import { recordPresentation, showsCurrentCapture } from './surfacePassEvidence'
import { footprintRect } from '../primitives/elementFootprint'
import { landingAfterPress } from '../primitives/surface/surfaceContentPress'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import { joinCellsAtRest } from './cellsAtRest'
import { timeMeshWork } from './meshWork'
import { fillNormals, normalsReady } from './surfaceNormals'
import { extraAttributesFit } from './surfacePlane'
import { previousMeshesFor } from './previousMesh'
import type { HostInternal, SurfaceFrame, ViewportState } from './host'
import type { CanvasViewport } from '../primitives/surface/canvasViewport'
import type { GpuEngine } from './gpuEngine'
import { besideReady, captureStepCurrent, uploadSurfaceCapture, type SurfaceCaptureStep } from './surfaceUpload'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type {
  GpuDrawItem,
  GpuGeometry,
  GpuMaterial,
  GpuPassReceipt,
  GpuSurfaceTexture,
} from './webgpu'

export interface SurfaceTick<T> {
  readonly frame: SurfaceFrame
  readonly preReadRect?: DOMRect | null
  readonly source: DomTextureSource
  readonly surface: SurfaceRuntime<T>
  readonly lighting: SurfaceLighting
  /** The identity epoch of the registration this tick serves; a receipt from an earlier one proves nothing. */
  readonly acquiredEpoch: number
  readonly engine: GpuEngine
  readonly internal: HostInternal
}

// The canvas's viewport for an `onFrame`. A scroll moves a windowed canvas and
// its camera without a draw, so reading where either stands marks the frame,
// and the canvas redraws on the next scroll.
function canvasViewportReads(viewport: ViewportState, onPositionRead: () => void): CanvasViewport {
  return {
    get left() {
      onPositionRead()
      return viewport.left
    },
    get top() {
      onPositionRead()
      return viewport.top
    },
    get cameraX() {
      onPositionRead()
      return viewport.cameraX
    },
    get cameraY() {
      onPositionRead()
      return viewport.cameraY
    },
    width: viewport.width,
    height: viewport.height,
    dpr: viewport.dpr,
    cameraZ: viewport.cameraZ,
  }
}

function atPageSize(rect: DOMRect | null, [width, height]: readonly [number, number]) {
  return rect?.width === width && rect.height === height
}

function updateSurfacePose<TUniforms>(
  tick: SurfaceTick<TUniforms>, geo: GpuGeometry, slot: SurfaceMaterialPresentation, crossing: CrossingState,
) {
  const { frame, preReadRect, source, surface } = tick
  const mat = slot.material
  const { dtMs, elapsedMs, viewport } = frame
  const { placement, placeEl, size, pixelSnap, onFrame } = surface.props
  const elementRect = preReadRect === undefined ? placeEl?.getBoundingClientRect() ?? null : preReadRect
  const drawn = surface.copy?.boxes.at(surface.gpu.tex?.uploadedRead() ?? -1) ?? null
  const pageRect = elementRect && drawn ? footprintRect(elementRect, drawn) : elementRect
  const content = storeContent(surface.gpu.tex, source)
  const basePose = computeBasePose(placement, pageRect, viewport, size)
  const matchesDom = placement === 'match-dom'
  const initial = matchesDom ? basePose : surface.pose
  if (matchesDom) surface.pose = basePose
  let authored: SurfacePose | undefined

  const progress = crossing.ramp
  const easedProgress = crossingProgress(progress)
  const readsCanvasPosition = () => {
    frame.usesViewport = true
  }
  const keepGoing = onFrame?.({
    dtMs,
    elapsedMs,
    progress,
    easedProgress,
    phase: crossing.phase,
    presentation: surface.presentation(),
    size,
    chrome: surface.gpu.upload.chrome,
    geometry: geo,
    material: mat,
    viewport: canvasViewportReads(viewport, readsCanvasPosition),
    get pageRect() {
      readsCanvasPosition()
      return pageRect
    },
    basePose,
    get pose() {
      return authored ?? basePose
    },
    setPose: (p) => {
      authored = p
      surface.pose = p
    },
    snapPose: (x, y, mag) => {
      readsCanvasPosition()
      return snapStorePose(x, y, size, content, viewport, source, mag)
    },
    deform: (place) => {
      surface.gpu.planeShape.place = place
      const { renderer } = surface.inputs.host
      timeMeshWork(() => {
        tick.engine.deformGpuGeometry(geo, size, place, () => {
          if (renderer) previousMeshesFor(renderer).beforeWrite(surface.id)
        })
      })
    },
    setExtraAttribute: (slot, data) => {
      surface.gpu.planeShape.extra.set(slot, { data, vertexCount: geo.vertexCount })
      geo.setExtraAttribute(slot, data)
    },
    setUniforms: (values) => {
      if (isManifestMaterial<TUniforms>(mat)) mat.setUniforms(values)
    },
    setCustomUniforms: (data) => mat.writeCustomUniforms(data),
  })
  surface.setFrameClaim(keepGoing === true)
  // Page placement always snaps, including an authored return to the
  // same pose. Other flat poses follow pixelSnap (decisions.md #22).
  const pose = authored ?? initial
  const showsPagePlacement = matchesDom && coincidesWith(pose, basePose)
  const pageCopy = showsPagePlacement && keepGoing !== true && slot.shown.kind === 'unlit' && !geo.deformed
    && atPageSize(pageRect, size)
  return { pose: applyStorePixelSnap(pose, pixelSnap || showsPagePlacement, size, content, viewport, source), pageRect, pageCopy }
}

// Read after the scene's `onFrame`, the only place it sets an extra attribute. A ready material of the current selection
// that reads one still unset, or set with other than one stride per vertex, refuses, which ends the lift and its frame claims; a standing-in earlier material is not
// checked, as it is not the Surface's material (decisions.md #137).
function refuseUnsetAttributes<T>(tick: SurfaceTick<T>, geo: GpuGeometry, presentation: SurfaceMaterialPresentation): void {
  const { surface } = tick
  const slot = surface.gpu.materialSlot
  if (!slot || presentation.material !== slot.material || surface.gpu.attributesMissing === slot) return
  if (!slot.material.isReady() || extraAttributesFit(geo, slot.material.extraAttributes)) return
  surface.gpu.attributesMissing = slot
  tick.internal.deferPostRender(() => { if (surface.mounted) surface.materialChanged() })
}

// Only an exclusive Surface has a page copy that shows while it is held; the rect that places any other is not one.
function pageCopyRect<T>(surface: SurfaceRuntime<T>, placedRect: DOMRect | null): DOMRect | null {
  return surface.props.exclusive ? placedRect : null
}

function pushShadow<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, card: GpuDrawItem,
  { material, pose, padDrawn }: { readonly material: GpuMaterial; readonly pose: SurfacePose; readonly padDrawn: boolean },
): void {
  const { frame, surface } = tick
  const { shadow, upload: { chrome } } = surface.gpu
  const { phase } = surface.crossing
  if (!shadow || phase === 'lifting' || crossingDraws(phase).page) return
  const { viewport } = frame
  const shadowItems = shadow.updateDrawItem({
    size: surface.props.size,
    viewportSize: [viewport.width, viewport.height],
    camera: [viewport.cameraZ, viewport.dpr, frame.elapsedMs * 0.001, frame.dtMs * 0.001],
    cameraPos: [viewport.cameraX, viewport.cameraY, viewport.cameraZ],
    radii: chrome.radii,
    shadowLayers: padDrawn ? undefined : chrome.shadow,
    pose,
    light: tick.engine.resolveShadowLight(viewport, tick.lighting),
    viewProj: viewport.viewProj,
    view: card.view,
    sampler: tex.sampler,
    surfaceShare: tex.share(tick.source.size()),
    colorWrite: card.colorWrite,
    renderOrder: surface.props.renderOrder,
    cardMaterial: material,
    cardGeo: card.geometry,
    worldMat: surface.worldMat,
  })
  if (shadowItems) frame.items.push(...shadowItems)
}

// A custom material may paint in the margin, and a finish without a color writes no depth, so both keep the fade.
function cutAtBox(shown: SurfaceMaterialPresentation['shown']): GpuDrawItem['cutAtBox'] {
  return shown.kind === 'finish' && shown.material.body.color !== null ? 'card' : undefined
}

/** Appends the Surface's draw items; true when they write color, so the scene shows this upload. */
function appendSurfaceDraw<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, geo: GpuGeometry, materialSlot: SurfaceMaterialPresentation,
): boolean {
  const { frame, surface } = tick
  const { worldMat, invWorldMat } = surface
  const { viewport } = frame
  const { size, renderOrder } = surface.props
  const { shadow, upload: { chrome }, geometryParameters } = surface.gpu
  const apron = geometryParameters ? [geometryParameters[4], geometryParameters[5]] as const : NO_APRON
  const mat = materialSlot.material
  const crossing = surface.crossing
  const ready = readinessSettled(surface.readiness)
  const { pose: poseToDraw, pageRect: placedRect, pageCopy } = updateSurfacePose(tick, geo, materialSlot, crossing)
  const wasRemoved = surface.gpu.geo === null
  if (wasRemoved) return false
  fillNormals(surface, geo, mat, frame)
  refuseUnsetAttributes(tick, geo, materialSlot)
  const pageRect = pageCopyRect(surface, placedRect)
  const shown = materialSlot.shown
  const paintOrigin = tex.origin()
  if (ready && culledOffCanvas(surface, poseToDraw, pageRect, apron, viewport)) {
    surface.landingWait.clear()
    return false
  }
  const { planeDrawsPad, padDraw } = padDraws(surface, shown.kind, tex.padded())
  surface.gpu.cssShadowFading = cssShadowFades(surface, poseToDraw.z)
  frame.usesViewport ||= changesOnScroll(poseToDraw, geo, mat, shown)
  frame.usesKeyLight ||= shown.kind === 'finish' || shadow !== null
  const mvp = buildWorldAndMvp(poseToDraw, viewport.viewProj, worldMat, invWorldMat)
  joinCellsAtRest(geo, mat, poseToDraw, mvp, viewport, frame.nowMs)
  const { cover, heldOffCanvas } = heldCover(surface, mvp, apron, viewport)
  // Stage-1 'lifting' stays write-free (`decisions.md #29`); 'gl'/'landing' write color.
  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !heldOffCanvas
  const view = tex.view(shown.format)
  const surfaceShare = tex.share(tick.source.size())

  const cardItem: GpuDrawItem = {
    geometry: geo,
    material: planeMaterial(surface, mat, planeDrawsPad, poseToDraw.z),
    view,
    sampler: pageCopy ? tex.pageSampler(poseToDraw, size, viewport, surfaceShare) : tex.sampler,
    modelWorld: worldMat,
    mvp,
    size,
    radii: chrome.radii,
    cornersCarried: chrome.cornersCarried && !padDraw,
    uvRect: computeBleedUvRect(size, apron),
    cutAtBox: cutAtBox(shown),
    surfaceShare,
    paintOrigin,
    colorWrite,
    canTurn: surface.props.onFrame !== undefined,
    renderOrder,
    onPassComplete(receipt) {
      surface.gpu.samplesPending = receipt.samplesPending === true
      if (receipt.colorWritten && receipt.triangles > 0) {
        frame.drewColor.add(surface.id)
        const { canvas } = surface.inputs.host
        if (canvas) tick.source.retouches?.shown(canvas)
      }
      recordPassEvidence(tick, tex, receipt)
      if (surface.mounted) surface.reconcileWorkClaim()
    },
  }

  const firstItem = frame.items.length
  pushShadow(tick, tex, cardItem, { material: mat, pose: poseToDraw, padDrawn: planeDrawsPad || Boolean(padDraw) })
  const padItem = padDraw?.item(cardItem, tex.view('rgba8unorm'), shadowTerms(surface, poseToDraw.z))
  if (padItem) frame.items.push(padItem)
  const light = edgeLightDraws(tick, cardItem, tex, shown)
  if (light?.glow) frame.items.push(light.glow)
  const card = frame.items.push(cardItem) - 1
  if (light) frame.items.push(light.face)
  // Every draw above belongs to the Surface, so a reveal section or a landing that withholds the card withholds them all.
  markOwner(frame.items, firstItem, surface.id)
  const section = surface.props.member?.collect(frame.items, firstItem, cardItem)
  recordLanding(tick, { start: firstItem, card, section, cover, pageRect, material: mat })
  return colorWrite
}

// A Surface whose page copy still shows lands by the landing law (decisions.md #111); a reveal section's member takes
// part while its section may open on the submission (surfaceLanding.ts). A Surface whose material failed never lifts
// (SurfaceRuntime.headedToScene), so no Surface waits for it.
function recordLanding<T>(
  tick: SurfaceTick<T>,
  draw: {
    start: number; card: number; section: RevealSection | undefined; cover: LandingRect | null; pageRect: DOMRect | null; material: GpuMaterial
  },
): void {
  const { frame, surface } = tick
  if (!surface.pageHeld) {
    surface.landingWait.clear()
    return
  }
  frame.items.landings ??= []
  frame.items.landings.push({
    kind: 'drawn',
    start: draw.start,
    end: frame.items.length,
    card: draw.card,
    cover: landingShown(draw.cover, frame.viewport),
    pageBox: landingShown(landingPageBox(draw.pageRect, frame.viewport), frame.viewport),
    wait: surface.landingWait,
    section: draw.section,
  })
}

const NO_APRON = [0, 0] as const

// The store's outer ink draws flat or bent: the default plane draws it, and the pad draw under any other material (decisions.md #97).
function padDraws<T>(surface: SurfaceRuntime<T>, kind: SurfaceMaterialPresentation['shown']['kind'], padded: boolean) {
  const planeDrawsPad = padded && kind === 'unlit'
  return { planeDrawsPad, padDraw: padded && !planeDrawsPad ? surface.gpu.padDraw : null }
}

// A Surface whose `shadow` fades the CSS shadow weighs the one in its store by altitude (decisions.md #103).
function planeMaterial<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial, planeDrawsPad: boolean, altitude: number): GpuMaterial {
  const terms = planeDrawsPad ? shadowTerms(surface, altitude) : null
  return (terms && surface.gpu.shadowApart?.material(terms)) ?? mat
}

function cssShadowFades<T>(surface: SurfaceRuntime<T>, altitude: number): boolean {
  const { shadow, shadowMod } = surface.props
  const options = shadow === true || shadow === false ? undefined : shadow
  const fades = options?.fadeCssShadow === true
  return fades && shadowMod !== null && shadowMod.cssShadowWeight(altitude, true) < 1
}

function shadowTerms<T>(surface: SurfaceRuntime<T>, altitude: number) {
  const scale = surface.source?.scale() ?? 1
  return surface.gpu.shadowApart?.terms(altitude, surface.gpu.upload.chrome, surface.props.size, scale, storeUploadsMips(surface.props.resolution, scale)) ?? null
}

// A Surface the landing law or its unopened reveal section holds back has not drawn
// color yet, so its ramp starts on its first color draw (decisions.md #111).
function firstDrawWithheld<T>(surface: SurfaceTick<T>['surface']): boolean {
  return surface.landingWait.held || surface.props.member?.deciding() !== undefined
}

// A Surface drawn nowhere in the scene has no material, shadow or directions to wait on.
function stepLift<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial | null, tex: GpuSurfaceTexture, nowMs: number): CrossingState {
  const { crossing } = surface
  const waitOver = captureWaitOver(crossing, nowMs)
  const shadowReady = !mat || !surface.props.shadow || Boolean(surface.gpu.shadow?.isReady()) || waitOver
  // A draw that binds a placeholder for a texture it samples shows less than the page does (decisions.md #95).
  const samplesShown = !mat || surface.gpu.samplesPending === false || waitOver
  const warmed = readinessSettled(surface.readiness) && (mat ? mat.isReady() && besideReady(surface, mat, tex) : true) && tex.uploaded() && shadowReady && samplesShown
  const contentCurrent = waitOver || tex.uploadedRead() >= surface.askRead
  const presented = warmed && contentCurrent && normalsReady(surface, mat, nowMs)
  return crossingFrame(crossing, { presented: presented ? 1 : 0, required: 1, contentCurrent }, nowMs)
}

function stepCrossingAtFrameStart<T>(tick: SurfaceTick<T>, mat: GpuMaterial | null, tex: GpuSurfaceTexture): CrossingState {
  const { surface } = tick
  const crossing = surface.crossing
  const { nowMs } = tick.frame
  if (crossing.phase === 'lifting') return stepLift(surface, mat, tex, nowMs)
  if (crossing.phase === 'gl' && firstDrawWithheld(surface)) return crossing
  if (crossing.phase === 'gl' || crossing.phase === 'landing') {
    const next = crossingFrame(crossing, { presented: 1, required: 1, contentCurrent: true }, nowMs)
    return landingAfterPress(crossing, next, () => (surface.hold.contentPress?.watch.pressing() ?? false) || (surface.gpu.edgeLight?.holdsLanding(nowMs) ?? false))
  }
  return crossing
}

function markOwner(items: readonly GpuDrawItem[], start: number, owner: string): void {
  for (let index = start; index < items.length; index += 1) {
    const item = items[index]
    if (item) item.owner = owner
  }
}

function recordPassEvidence<T>(tick: SurfaceTick<T>, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  const { surface } = tick
  if (!showsCurrentCapture(surface, tick.acquiredEpoch, tex)) return
  if (receipt.colorWritten && receipt.triangles > 0) tick.frame.surfaceDrawOrder.add(surface.id)
  recordPresentation(surface, receipt)
}

/** Runs per-Surface crossing step, readiness proof, and GPU draw-item generation inside `Surface.tick`. */
export function advanceAndTickSurface<T>(tick: SurfaceTick<T>, capture: SurfaceCaptureStep | null): void {
  const { surface } = tick
  const step = capture && captureStepCurrent(surface, capture) ? capture : uploadSurfaceCapture(tick)
  if (!step) {
    surface.setFrameClaim(false)
    return
  }
  const { presentation, tex } = step
  if (!presentation) surface.landingWait.clear()
  const nextCrossing = stepCrossingAtFrameStart(tick, presentation?.material ?? null, tex)
  const crossed = nextCrossing !== surface.crossing
  if (crossed) {
    const prevPhase = surface.crossing.phase
    const wasTransitioning = surface.transitioning()
    surface.crossing = nextCrossing
    if (nextCrossing.phase === 'page' && prevPhase === 'landing') {
      surface.enterPage()
      surface.syncDomHold()
    }
    if (surface.transitioning() !== wasTransitioning) surface.publishStatus()
  }
  // A claim can end on state no crossing change marks, such as a lift's capture wait or a landing wait a cull cleared.
  surface.reconcileWorkClaim()
  if (!crossingDraws(surface.crossing.phase).gl) {
    surface.landingWait.clear()
    surface.gpu.shownReadAt = null
    surface.setFrameClaim(false)
    const idle = () => !surface.inScene && surface.crossing.phase === 'page'
    if (idle()) tick.internal.deferPostRender(() => { if (idle()) surface.teardown() })
    return
  }
  // Re-read: a chrome change in `materialForCapture` re-pads the store and replaces the plane.
  const geo = surface.gpu.geo
  if (presentation && geo) {
    const drawsColor = appendSurfaceDraw(tick, tex, geo, presentation)
    surface.gpu.shownReadAt = tex.uploadedReadAt()
    if (drawsColor) surface.copy?.followShownCopy()
  }
  else surface.setFrameClaim(false)
}
