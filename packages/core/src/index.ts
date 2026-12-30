// The kernel's public surface. It grows one layer at a time —
// mapping → paint → pointer → transfer → chrome → physics — and only after
// the layer's conformance contract has landed.

// mapping — who owns the coordinates
export {
  cameraDistance,
  planeScale,
  texelDemand,
  screenToPlane,
  planeToScreen,
  carryToPlane,
  type CameraViewport,
} from './mapping/camera'
export {
  deviceGridOffset,
  pixelGridSnap,
  type PixelGridInput,
  type PixelGridSnap,
} from './mapping/pixelGrid'
export { roundDevicePx } from './mapping/devicePx'
export {
  AFFINE_IDENTITY,
  affineIsMatchable,
  composeMatchableChain,
  parseTransformMatrix,
  rectIsMeasurable,
  rectToNdc,
  type Affine2D,
  type NdcBox,
  type RectLike,
  type ViewportLike,
} from './mapping/domRect'
export {
  SURFACE_ANCHOR_ATTRIBUTE,
  surfaceAnchorSet,
  type SourceUvRect,
  type SurfaceAnchorReading,
  type SurfaceAnchorSet,
} from './mapping/surfaceAnchors'
export { surfaceViewRegion, fitSurfaceView } from './mapping/surfaceView'
export { sampleUvPosition, type UvSample } from './mapping/uvSampling'
export { type Vec3Like, type Vec3Readonly } from './math/vec3'

// loading — code a page downloads only when it needs it (decisions.md #79)
export { keepLoading, lazyModule, type LazyModule, type LazyModuleState } from './loading/lazyModule'

// paint — who owns the pixels + paint (texture contract = decisions.md #5)
export {
  createCanvasFrameSource,
  type CanvasFrameSource,
  type CanvasFrameSourceOptions,
  type FrameFormat,
  type FrameId,
  type FrameOrigin,
  type FrameSource,
  type FrameSourceSubscriber,
} from './paint/frameSource'
export {
  DEFAULT_TIERS,
  MAX_TEXTURE_EDGE,
  TEXTURE_ANISOTROPY,
  selectLodTier,
  seedTier,
  tiersInRange,
  maxTier,
  clampScale,
  clampTiers,
} from './paint/lodTier'
export {
  paintStats,
  listenForRepaintSignals,
  captureContext,
  captureMemoryChosen,
  UnsupportedPlatformError,
  type DomPaintReceipt,
  type DomTextureSource,
  type DomTextureSourceOptions,
  type PaintStats,
} from './paint/domTextureSource'
export { replayPlacement, type PaintPlacement, type RasterPlacement, type ReplayCut } from './paint/rasterCarry'
export { HELD_HIT_ATTRIBUTE, PARKED_HOST_ATTRIBUTE, parkFrame, setParkedHittable } from './paint/parking'
export { parkAway, shutHeldFaces } from './paint/parkAway'
export { HELD_PAGE_ATTRIBUTE, isPageHoldTransition, isPageHoldWrite, isUnderPageHold, pageHeldAttributes, pageHoldWriting, setPageHeld, withPageHoldsLifted, type PageHoldOptions, type PageHoldOwner } from './paint/pageHold'
export { setSurfaceHeld } from './paint/surfaceHold'
export { ALPHA_DISCARD_FLOOR } from './paint/alphaDiscard'
export { allocateSourceId } from './paint/sourceIdentity'
export {
  computeObjectFitPlacement,
  parseObjectPosition,
  type MediaFitInput,
  type MediaPlacement,
} from './paint/mediaFit'
export {
  captureAvailable,
  captureEngine,
  createDomTextureSource,
  domTextureSourceOf,
  setCaptureEngine,
  type CaptureEngine,
} from './paint/captureEngine'
export {
  detectHtmlInCanvas,
  htmlInCanvasEngine,
  type HtmlInCanvasSupport,
} from './paint/htmlInCanvas'
export { createRasterizedSource, type CaptureClock } from './paint/rasterizedSource'
export { captureWritesFilter, openCaptureWrites } from './paint/captureWrites'
export { controlsUnchangedSince, withoutRestoredWrites } from './paint/restoredWrites'
export type { ElementRasterizer, RasterImage, RasterizeOptions } from './paint/rasterizer'
export { withFieldText, withPrivateElement, type FieldText } from './paint/fieldText'
export type { SelectionBox } from './paint/selectionBoxes'
export type { ElementSelection, RecoloredText, SelectedBlock } from './paint/textSelection'
export { createSelectionColorReader } from './paint/selectionColors'
export { createInputWindow, INPUT_EVENTS, INPUT_WINDOW_MS, restoreScroll, type HearOptions, type InputWindow } from './paint/inputWindow'
export { hasRunningMotion, holdMotion, matchMotion, matchMotionPairs, readMotionPoses, releaseMotion, rewindMotion, runningAnimations, stopMotionAt, type MotionPoses, type StoppedMotion } from './paint/motionHold'
export {
  DENSITY_BAND,
  storeForBox,
  uploadNeedsRealloc,
  type TextureStore,
} from './paint/textureStorage'

// pointer — provenance + the pointer-exit protocol
export { relay, isRelayed, isRelayedEvent, withHandTime, type NativeEventCarrier } from './pointer/relay'
export { ACTIVE_ATTR, HOVER_ATTR } from './pointer/twins'
export {
  hasMirroredActive,
  hasMirroredHover,
  lastPointerPlace,
  pointerSampleOf,
  releasedSample,
  seedActiveFromPage,
  seedHoverFromPage,
  trackPointerPlace,
  type ForwardPointerSample,
  type PointerPlace,
} from './pointer/pointerMirror'
export {
  deepestElementAt,
  forwardPointer,
  notePointerModality,
  trackFocusModality,
  type ForwardResult,
} from './pointer/forwardEvents'
export { onPressLost } from './pointer/lostPress'
export { createHitArea, isHitAreaCopy, isOnCanvas, topmostOverCanvas, type HitArea } from './pointer/hitArea'
export { HIT_AREA_ATTRIBUTE, rendererCanvasOf } from './pointer/hitAreaCanvas'
export { boxVertices, flatCardVertices, hitPath, outlineFor, projectedOutline, type CanvasBox, type HitOutline } from './pointer/hitOutline'
export { followPress, type FollowedPress, type PressFollower } from './pointer/followPress'
export { createPressClicks, type PressClicks } from './pointer/pressClick'
export { bridgeHover } from './pointer/landingBridge'
export { silenceHoverMove, surfaceCursorAt } from './pointer/hoverMirror'
export { guardPointerCapture } from './pointer/captureGuard'
export { clearPointerState, trackDrag } from './pointer/surfaceDrag'
export { forwardWheel, trackWheel } from './pointer/forwardWheel'
export { hasRelayedHover } from './pointer/relayedHover'
// pointer — the second route, and the law that picks between them (#39)
export {
  pointerRouteDuties,
  pointerRouteHandoff,
  routeFor,
  type PointerRoute,
  type PointerRouteConditions,
  type PointerRouteDuties,
  type PointerRouteHandoff,
  type PointerRouteRequest,
} from './pointer/pointerRoute'
export {
  createSurfacePose,
  poseOnScreen,
  surfacePose,
  type Mat4Elements,
  type SurfacePose,
  type SurfacePoseInput,
} from './pointer/surfacePose'
export {
  createNativePointerRig,
  nativeRideStyle,
  rendererCoversHost,
  zIndexAbove,
  type NativePointerRig,
  type SurfaceRideStyle,
} from './pointer/nativeRoute'

// transfer — the handoff
export {
  presentationReceiptSatisfies,
  presentationRoute,
  type PresentationReceipt,
  type PresentationRequirement,
  type PresentationRoute,
  type SurfacePassEvidence,
} from './transfer/presentation'
export {
  partSetEmpty,
  partSetExpect,
  partSetMissing,
  partSetRegister,
  surfaceAcquire,
  surfaceEpochCurrent,
  surfaceHolds,
  surfaceRelease,
  surfaceUnclaimed,
  type SurfaceIdentity,
  type SurfacePartId,
  type SurfacePartSet,
} from './transfer/surfaceIdentity'
export {
  readinessAtBirth,
  readinessPending,
  readinessProve,
  readinessReborn,
  readinessRegister,
  readinessSettled,
  readinessUnregister,
  type SurfacePresenterKey,
  type SurfaceReadiness,
} from './transfer/surfaceReadiness'
export {
  crossingAtRest,
  crossingRequest,
  crossingDrive,
  crossingFrame,
  crossingDraws,
  crossingPointer,
  crossingPresentation,
  crossingProgress,
  crossingRange,
  crossingCurve,
  type CrossingPhase,
  type CrossingEvidence,
  type CrossingState,
} from './transfer/crossing'
export { LANDING_WAIT_MS, landingGroupUnready, landingWithheld, projectedCover, type ClipCorner, type LandingAbove, type LandingCandidate, type LandingRect } from './transfer/landing'
export { captureWaitOver, CURRENT_CAPTURE_WAIT_MS } from './transfer/captureWait'
export { frameStepMs, FRAME_STEP_CEILING_MS, IDLE_RESUME_STEP_MS } from './transfer/frameStep'
export { drawsBeforePaintWithinLimit, drawsWithinLimit, MAX_FRAMES_IN_FLIGHT } from './transfer/framesInFlight'
export { createMotionCarrier, type MotionCarrier } from './transfer/motionCarrier'

// chrome — measurement
export {
  parseBoxShadow,
  resolveRadii,
  surfaceRadiusSd,
  measureSurfaceChrome,
  warnOutlineOutside,
  chromeEquals,
  EMPTY_CHROME,
  type SurfaceShadowLayer,
  type SurfaceOutline,
  type SurfaceChrome,
} from './chrome/surfaceChrome'
export { EDGE_LOOK } from './chrome/edgeLight'
// physics — physical controls
export {
  type Body1D,
  type Field,
  composeFields,
  damping,
  detentField,
  step,
  hopImpulse,
} from './physics/physics1D'
