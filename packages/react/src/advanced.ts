// @petepetrash/munari/advanced — the kernel, and the escape hatches.
//
// The root entry is curated to what a scene ordinarily reaches for. This
// entry is the deliberate second doorway for the two things that fall
// outside it: the whole of @munari/core, and the React primitives that
// carry pixels another system already renders.
//
// The kernel is re-exported WHOLE, not curated: every name in
// @munari/core is contract-covered (tests/conformance), so there is
// nothing to hide and no drift for a partial re-export to accumulate.
// The import path is the warning — a consumer who lands here has asked
// for the layer under the Surface, and its names move with the kernel
// rather than with the component API.

export * from '@munari/core'

// A caller-owned canvas presented on a mesh. Inside a <SurfaceCanvas> its receipts go
// through the host's frame tail, so a post-processed frame can present.
export {
  FrameSurface,
  type FrameDrawReceipt,
  type FrameSurfaceProps,
} from './primitives/FrameSurface'
// The canvas texture a FrameSurface owns, for a child under material="none".
// The root entry's useSurfaceTexture reads a DOM capture instead.
export { useSurfaceTexture as useFrameTexture } from './primitives/SurfaceContext'
export { useSurfaceOutput, type SurfaceOutputHandlers } from './primitives/surface/useSurfaceOutput'

// Idle motion whose source of truth is a JS carrier rather than the
// compositor's clock. The page writes the sample, the mesh reads the same
// sample, and motion crosses the threshold mid-flight (decisions.md #30).
// Here rather than at the root: it is a mechanism for content that must
// keep moving THROUGH a handoff, which is a scene deliberately reaching
// under the Surface, not an ordinary Surface's business.
export { useCarriedMotion, type CarriedMotion, type CarriedMotionOptions } from './primitives/useCarriedMotion'

// A scene that draws a Surface's pixels itself — a composite over the live
// capture, a frozen film — still owes the readiness ledger a presenter.
// This is that seam, and only that: register, prove, present, and the two
// reads a manual draw is gated on.
export {
  surfaceManualPresenter,
  type SurfaceManualPresenter,
} from './primitives/surface/surfaceManualPresenter'
export { readSurfaceFrameState, type SurfaceFrameState } from './primitives/surface/surfaceFrame'

export { inspectCapture } from './primitives/capture'

// The finish material itself, for a material slot that bends or turns a
// finish's normal or changes its body color before it is lit.
export { useSurfaceFinishMaterial } from './primitives/surface/useSurfaceFinishMaterial'
export type { SurfaceFinishMaterialInputs } from './primitives/surface/SurfaceFinishMaterial'
export { waitForDrawPipelines, prebuildPipelines, type DrawPipelineWait } from './primitives/surface/surfaceDrawPipelines'
export type { FinishShadingInputs } from './primitives/surface/finishNodes'

// The canvas side of a capture transition. Provisional: its shape may change
// in any release. The app side, useCaptureTransition, is in the root entry.
export {
  useCaptureTransitionEffect,
  type CaptureTransitionControls,
  type CaptureTransitionEffect,
  type CaptureTransitionRun,
  type CaptureTransitionSide,
  type CaptureTransitionSnapshot,
} from './primitives/captureTransitionEffect'
export type { CaptureTransitionRequest } from './primitives/captureTransition'

// An inert copy of live content that paints like it, for an effect that draws
// a picture of the page: the same copy both bindings build.
export { createVisualCopy } from './primitives/visualCopy'
export type { VisualCopy, VisualCopyOptions } from './primitives/domSnapshot'

// A scene that runs its own fullscreen passes draws them through this, so a
// pass's output lands where the next pass samples it (passMaterial.ts).
export { passMaterial } from './lib/passMaterial'

// An app that creates its own WebGPURenderer stops three's endless
// animation-frame loop and runs the frame step before each frame it draws,
// as SurfaceCanvas does for its own renderer (rendererFrames.ts).
export { takeRendererFrames, type RendererFrames } from './primitives/surface/rendererFrames'

// One baked environment per scene. `bakeEnvironment` serves any
// WebGPURenderer and leaves the result to the caller; `useBakedEnvironment`
// claims a SurfaceCanvas scene's environment and frees it once the canvas
// stops drawing it (decisions.md #134, #135).
export { bakeEnvironment, type BakedEnvironment } from './primitives/environment/bakeEnvironment'
export {
  EnvironmentSourceError,
  type EnvironmentBakeOptions,
  type EnvironmentFaceSize,
  type EnvironmentSource,
} from './primitives/environment/environmentSource'
export {
  useBakedEnvironment,
  type BakedEnvironmentControl,
  type UseBakedEnvironmentOptions,
} from './primitives/environment/useBakedEnvironment'
