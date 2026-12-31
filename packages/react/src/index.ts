// @petepetrash/munari — the public surface.
//
// Live HTML in Three.js scenes through Chrome's HTML-in-canvas capability:
// the react/three binding over @munari/core (decisions.md #1). three +
// @react-three/fiber are PEER dependencies — we are three-first, and
// renderer abstraction is banned (decisions.md #1).
//
// This entry is CURATED. Everything here is something an ordinary scene
// reaches for: a Surface, the canvas that hosts one, the handle that
// moves it, and the reads a custom material or a DOM-aligned object
// needs. The kernel's own names and the escape hatches that carry a
// caller-owned renderer live behind `@petepetrash/munari/advanced`, so
// the shape a newcomer sees is the shape they should use. The lab imports these two
// entries and nothing else, so a gap shows up as a broken scene rather
// than a relative path quietly reaching around it.

// ── HTML, scene, and captured elements ───────────────────────────────────
export { Surface, SceneSurface } from './primitives/Surface'
export { useSurfaceStatus, useSurfaceRefresh, useSurfaceMotion, useSurfaceDriver, useFreezeSurface } from './primitives/surface/surfaceStoreHooks'
export type { SurfaceProps, SurfaceRootProps, SurfaceHTMLProps, SceneSurfaceHTMLProps, SceneSurfaceRootProps, SceneSurfaceProps, SurfaceSceneProps, SurfaceControls } from './primitives/Surface'
export type { SurfaceDriverFrame, SurfaceDriverStep, SurfaceMotionFrame } from './primitives/surface/surfaceStoreHooks'
export { useElementCapture, CaptureContent } from './primitives/elementCapture'
export type { ElementCapture, ElementCaptureOptions, CaptureContentProps } from './primitives/elementCapture'
export { useCaptureHandle, useCaptureFrame, useCaptureStatus } from './primitives/capture'
export type { CaptureHandle, CaptureFrame, CaptureStatus } from './primitives/capture'
// An app update that waits behind a capture of the content it changes. The
// effect that draws it is provisional and lives in /advanced.
export { useCaptureTransition, type CaptureTransition, type CaptureTransitionOptions } from './primitives/captureTransition'
export { SurfaceCanvas, type SurfaceCanvasProps } from './primitives/surface/SurfaceCanvas'
// Mapping a pointer event's client point into a canvas's scene, the same
// names the /gpu entry exports.
export { getCanvasViewport } from './primitives/surface/surfaceHostRegistry'
export type { CanvasViewport } from './primitives/surface/canvasViewport'
export { followPress, type FollowedPress, type PressFollower } from '@munari/core'
export { cameraDistance, carryToPlane, planeScale, planeToScreen, screenToPlane, texelDemand, type CameraViewport } from '@munari/core'
export { useCanvasFrame } from './primitives/canvasFrame'
export type { SurfaceQuality, SurfaceQualityLevel, SurfaceQualitySettings } from './primitives/surface/surfacePixelDensity'
export { Loading, LoadingPending, useLoadingWait, useLoadingStatus } from './primitives/loading'
export type { LoadingProps, LoadingStatus, LoadingReport, LoadingEntry, LoadingEntryKind, LoadingEntryState, LoadingWaitOptions, LoadingWaitReason } from './primitives/loading'
export type { SurfaceCanvasId } from './primitives/surface/surfaceHostRegistry'
export type { SurfaceIdentityProps } from './primitives/surface/SurfaceRoot'
export type { SurfacePointerEvents, SurfaceRadius, SurfaceMeshProps } from './primitives/surface/SurfaceMesh'
export type { SurfacePrewarmProps } from './primitives/surface/SurfacePrewarm'
export type { SurfaceResolution, SurfaceSize } from './primitives/surface/surfaceSourceRuntime'

// ── Identity and frame reads ─────────────────────────────────────────────
export { createSurface, useSurfaceHandle, useSurfaceProgress, type SurfaceHandle, type SurfaceProgress } from './primitives/surface/surfaceHandle'

// ── What a Surface hands its children ────────────────────────────────────
// A Surface.Mesh can supply its own material. These hooks read its texture,
// and measured chrome.
//
// `useSurfaceTextureOf` is the one that reaches OUTSIDE the slot: a handle
// names content, and a source paints and uploads with no presenter at all,
// so a material can mix a second live capture the page shows nowhere.
export {
  useSurfaceChrome,
  useSurfaceSourceRoot,
  useSurfaceTexture,
  useSurfaceTextureOf,
  type SurfaceChromeState,
} from './primitives/surface/surfaceContext'
export { useSurfaceNodes, type SurfaceNodes } from './primitives/surface/surfaceMaterials'

// ── Effects ──────────────────────────────────────────────────────────────
// What a Surface draws beside its content, listed in `effects`.
export { edgeLight } from './primitives/surface/edgeLightEffect'
export { defineSurfaceEffect, type SurfaceEffectDefinition, type SurfaceEffectNodes, type SurfaceEffectShade } from './primitives/surface/defineSurfaceEffect'
export type { SurfaceEffect, SurfaceEffectList } from './primitives/surface/surfaceEffect'

// ── Finishes and light ───────────────────────────────────────────────────
// A finish is plain data on Surface.Root; the canvas lights it. The presets
// are copyable values in registry/finishes, not exports.
export type { SurfaceEdgeLight } from './primitives/surface/edgeLightLaw'
export type { FinishValues, SurfaceDetailKind, SurfaceFinish } from './primitives/surface/surfaceFinish'
export {
  createSurfaceLight,
  type KeyLight,
  type LightPosition,
  type PointerKind,
  type SurfaceLight,
  type ReflectedPanel,
  type SurfaceLighting,
  type SurfaceLightOptions,
} from './primitives/surface/surfaceLight'
// Ambient motion that rests after a pause without input, and the hook that
// keeps a canvas drawing until it does (decisions.md #87).
export { createRestClock, type RestClock, type RestClockOptions } from './primitives/restClock'
export { useRestClock } from './primitives/surface/useRestClock'
// The shader half of the corner mask (the JS half lives in the kernel), for a
// node material that samples a second capture with its own size and radii.
export { applyCornerMask, surfaceRadiusMask } from './lib/surfaceRadius'
export { decodeSurfaceColor, encodeSurfaceColor, encodedOutput, premultipliedOutput } from './lib/surfaceOutput'
export { ALPHA_DISCARD_FLOOR } from '@munari/core'
// The one sanctioned way to bend a presented Surface. Vertices move, so the
// raycast hits the shape the eye sees and relayed input stays correct on any
// deformation; a vertex-shader warp bends only pixels and silently gets
// flat-pose hit testing (decisions.md #35).
export {
  deformSurfaceGeometry,
  type SurfaceDeformPoint,
} from './primitives/surface/surfaceDeform'

// ── DOM-aligned objects ──────────────────────────────────────────────────
// A named box inside the source, read in the geometry's own coordinates,
// so a scene object can stand where an element stands.
export {
  useSurfaceAnchorBox,
  useSurfaceAnchorSet,
  type SurfaceAnchorBox,
  type SurfaceAnchorProps,
} from './primitives/surface/SurfaceAnchor'
export {
  SURFACE_ANCHOR_ATTRIBUTE,
  type PointerRouteRequest,
  type SourceUvRect,
  type SurfaceAnchorSet,
  type SurfaceChrome,
  type SurfacePartId,
} from '@munari/core'
export { SURFACE_FOCUS_ATTRIBUTE } from './primitives/surface/surfaceFocus'

// Receipt types for capture and advanced drawing. Ordinary Surface callbacks
// report presentation, readiness, and motion rather than these pixel receipts.
export type { DomPaintReceipt, PresentationReceipt, SurfaceAnchorReading } from '@munari/core'
// The capability check every consumer runs before deciding which tree to
// render. `useCaptureSupport` is the one to reach for: it is
// hydration-safe, and the branch it answers is decided above the Surface,
// where a handle's state is not yet the obvious place to look.
export {
  supportsCapture,
  useCaptureSupport,
  type SurfaceLiveFallback,
  type SurfaceSoftwareRendering,
} from './primitives/surface/surfaceSupport'

// ── Focus, and the camera that follows it ────────────────────────────────
export { FocusScene, FocusGroup, type FocusSceneProps, type FocusGroupProps } from './primitives/FocusScene'
export type { Viewport } from './lib/focusTree'
export type { Dir } from './lib/spatialNav'
export {
  useFocusScene,
  useFocusSceneEvents,
  useFocusReframe,
  useFocusNavPolicy,
} from './primitives/useFocusScene'
export type {
  FocusLevel,
  GroupFocusState,
  FocusCause,
  FocusSceneEvent,
  ReframeRequest,
  ReframeFulfiller,
  NudgeRequest,
  NavPolicy,
} from './primitives/focusContext'
// The camera rig that follows a FocusScene is NOT here. It is one scene's
// answer to how a camera should move, tuned against one layout, and a
// published component would make that answer the library's — so it ships as
// a copyable recipe under `registry/focus-orbit` instead (decisions.md #6),
// with its arc layout and camera poses beside it.

// ── Physical controls ────────────────────────────────────────────────────
export { Dial, type DialProps } from './primitives/controls/Dial'

export { createPageTarget, usePageTarget, type PageTarget } from './primitives/pageTarget'
export { useSurfaceBeforeRender, type SurfaceRenderFrame } from './primitives/surface/surfaceFrame'
export { useSurfaceDevicePixelRatio } from './primitives/surface/surfaceDevicePixelRatio'
export { useSurfaceCaptureScale, type SurfaceCaptureScale } from './primitives/surface/surfaceCaptureScale'
export type {
  SurfaceRefusalCode,
  SurfaceStatus,
  SurfaceStatusCode,
  SurfaceWaitCode,
  SurfaceViewDestination as SurfaceDestination,
  SurfaceViewPresentation as SurfacePresentation,
} from './primitives/surface/surfaceStatus'
export { formatSurfaceStatusReason } from './primitives/surface/surfaceStatusMessages'
export { useSurfaceBrowserRefusal, type SurfaceBrowserRefusal } from './primitives/surface/browserRefusal'
