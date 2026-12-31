// @petepetrash/munari/gpu — zero-Three, zero-TypeGPU WebGPU runtime entry.
//
// Everything needed to put live HTML into WebGPU surfaces and run compiled
// Material Manifests or physical SurfaceFinishes without bundling `three`,
// `@react-three/fiber`, or TypeGPU runtime code.

export {
  Surface,
  type SurfaceFrameContext,
  type SurfacePose,
  type SurfaceProps,
  type SurfaceRefreshMode,
  type SurfaceTexture,
} from './gpu/Surface'
export type { SurfaceRootProps, SurfaceHTMLProps, SurfaceViewProps } from './gpu/SurfaceView'
export type { PrewarmedSurface, SurfacePrewarmProps } from './gpu/SurfacePrewarm'
export { matchDomPose } from './gpu/surfaceDom'
export { ElementSurface, type ElementSurfaceProps } from './gpu/ElementSurface'
export { SurfaceReveal, type SurfaceRevealProps } from './gpu/SurfaceReveal'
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
export { createPageTarget, usePageTarget, type PageTarget } from './primitives/pageTarget'
export { createRestClock, type RestClock, type RestClockOptions } from './primitives/restClock'
export { createVisualCopy } from './primitives/visualCopy'
export type { VisualCopy, VisualCopyOptions } from './primitives/domSnapshot'
export { useRestClock } from './gpu/useRestClock'
export { pageShadow } from './gpu/pageShadowEffect'
export type { SurfaceShadowOptions } from './gpu/surfaceShadow'
export { edgeLight } from './gpu/edgeLightEffect'
export type { SurfaceEdgeLight } from './primitives/surface/edgeLightLaw'
export { defineSurfaceEffect, type SurfaceEffectCard, type SurfaceEffectDefinition } from './gpu/defineSurfaceEffect'
export type { SurfaceEffect, SurfaceEffectList } from './gpu/surfaceEffect'
export type { SurfaceSegmentAxis } from './gpu/surfacePlane'
export { SurfaceCanvas, type SurfaceCanvasProps } from './gpu/SurfaceCanvas'
export { createManifestDriver, unlitSurfaceManifest, type ManifestAttribute, type ManifestDriver, type ManifestMaterial, type ManifestStaticTexture, type ManifestStaticTextureData, type ManifestUniformSpec, type MaterialManifest } from './gpu/manifest'
export {
  createDynamicManifestDriver,
  createGpuDataTexture,
  importExternalVideoTexture,
  useGpuDomTexture,
  type CreateDynamicManifestDriverOptions,
  type DynamicExternalTextureSlot,
  type DynamicDriverValues,
  type DynamicManifestFallback,
  type DynamicSurfaceTextureSlot,
  type DynamicTexture2DSlot,
  type DynamicTextureSlot,
  type DynamicVideoCopySlot,
  type DynamicVideoSlot,
  type ExternalVideoSource,
  type GpuDataTexture,
  type GpuDomTextureHandle,
  type SurfaceBoxField,
  type UseGpuDomTextureOptions,
} from './gpu/dynamicTextures'
export { loadLtcTable } from './gpu/ltc'
export type { CanvasViewport } from './primitives/surface/canvasViewport'
export {
  getGpuHostStats,
  getCanvasViewport,
  requestGpuFrame,
  settleGpuFrames,
  simulateGpuDeviceLoss,
  stepGpuFrame,
  type GpuHostStats,
  type GpuSettleResult,
  type GpuStepResult,
} from './gpu/hostControls'
export {
  supportsCapture,
  useCaptureSupport,
  type SurfaceLiveFallback,
  type SurfaceSoftwareRendering,
} from './primitives/surface/surfaceSupport'
export { useSurfaceDevicePixelRatio } from './primitives/surface/surfaceDevicePixelRatio'
export type { SurfaceCaptureScale } from './primitives/surface/surfaceCaptureScaleTypes'
export type { GpuGeometry, GpuMaterial, GpuMaterialFactory, GpuRenderer } from './gpu/webgpu'
export type { SurfaceDeformPoint } from './primitives/surface/surfaceDeformLaw'
export { createSurfaceLight, type KeyLight, type LightPosition, type PointerKind, type ReflectedPanel, type SurfaceLight, type SurfaceLightOptions, type SurfaceLighting } from './primitives/surface/surfaceLight'
export type { FinishValues, SurfaceDetailKind, SurfaceFinish } from './primitives/surface/surfaceFinish'
export {
  cameraDistance,
  captureEngine,
  carryToPlane,
  followPress,
  paintStats,
  pixelGridSnap,
  planeScale,
  planeToScreen,
  screenToPlane,
  texelDemand,
  type CameraViewport,
  type FollowedPress,
  type PixelGridInput,
  type PixelGridSnap,
  type PressFollower,
} from '@munari/core'
