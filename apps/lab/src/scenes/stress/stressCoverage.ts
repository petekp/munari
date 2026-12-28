// Stress coverage — which stress section exercises each runtime export of
// the published entries, and why the rest are not called by the page.
//
// The law: every runtime export of `@petepetrash/munari`, `/advanced`,
// `/gpu` and `/snapdom` is named here exactly once per entry, either under
// the section that calls it or under a reason. `stressCoverage.test.ts`
// imports each entry and fails on a name this map leaves out, so a new
// export cannot ship without a decision about how the stress page reaches
// it. Types are erased at runtime; they ride with the values that carry
// them and are checked by the page's typecheck.
//
// Ownership: this module lists coverage; each section module owns its checks.

export const STRESS_SECTION_IDS = [
  'engine',
  'handoff-three',
  'handoff-gpu',
  'pointer',
  'capture',
  'anchors',
  'loading',
  'element-surface',
  'reveal',
  'materials-gpu',
  'materials-three',
  'glass',
  'frame-surface',
  'environment',
  'device-loss',
  'device-loss-three',
  'renderer-switch',
  'capture-transition',
  'focus',
  'mapping',
  'motion',
  'behaviors',
] as const

export type StressSectionId = (typeof STRESS_SECTION_IDS)[number]

export const STRESS_ENTRIES = ['root', 'advanced', 'gpu', 'snapdom'] as const

export type StressEntry = (typeof STRESS_ENTRIES)[number]

/**
 * A kernel layer whose laws the page reaches only through the bindings. Its
 * direct contract is the conformance suite (decisions.md #2), so calling the
 * pure laws again from the page would test a second copy of them.
 */
export type KernelLayer = 'chrome' | 'loading' | 'mapping' | 'paint' | 'physics' | 'pointer' | 'transfer'

export interface StressCoverage {
  /** The section that calls each export, by entry. */
  readonly called: Readonly<Record<StressEntry, Readonly<Partial<Record<StressSectionId, readonly string[]>>>>>
  /** Kernel exports of `/advanced` the page does not call, by conformance layer. */
  readonly kernel: Readonly<Record<KernelLayer, readonly string[]>>
  /** Exports the page does not call, with the reason. */
  readonly uncovered: Readonly<Record<StressEntry, Readonly<Record<string, string>>>>
}

const FOLLOW_PRESS_REASON = "a drag's own code calls it, and the page drags nothing; followPress.test.ts checks its contract and the lab's demos run it"

export const STRESS_COVERAGE: StressCoverage = {
  called: {
    root: {
      'engine': ['supportsCapture', 'useCaptureSupport', 'useSurfaceBrowserRefusal', 'formatSurfaceStatusReason'],
      'handoff-three': ['Surface', 'SurfaceCanvas', 'createSurface', 'useSurfaceHandle', 'useSurfaceStatus', 'useSurfaceProgress', 'useSurfaceBeforeRender'],
      'pointer': ['deformSurfaceGeometry'],
      'capture': ['useElementCapture', 'CaptureContent', 'useCaptureHandle', 'useCaptureFrame', 'useCaptureStatus', 'SceneSurface', 'useSurfaceTextureOf', 'useFreezeSurface', 'useSurfaceRefresh', 'useSurfaceSourceRoot'],
      'anchors': ['useSurfaceAnchorBox', 'useSurfaceAnchorSet', 'SURFACE_ANCHOR_ATTRIBUTE', 'useSurfaceChrome'],
      'loading': ['Loading', 'LoadingPending', 'useLoadingWait', 'useLoadingStatus'],
      'materials-three': ['useSurfaceNodes', 'useSurfaceTexture', 'createSurfaceLight', 'applyCornerMask', 'surfaceRadiusMask', 'encodedOutput', 'premultipliedOutput', 'decodeSurfaceColor', 'encodeSurfaceColor', 'ALPHA_DISCARD_FLOOR'],
      'renderer-switch': ['createPageTarget', 'usePageTarget'],
      'capture-transition': ['useCaptureTransition'],
      'focus': ['FocusScene', 'FocusGroup', 'useFocusScene', 'useFocusSceneEvents', 'useFocusReframe', 'useFocusNavPolicy', 'SURFACE_FOCUS_ATTRIBUTE', 'Dial'],
      'mapping': ['getCanvasViewport', 'cameraDistance', 'carryToPlane', 'planeScale', 'planeToScreen', 'screenToPlane', 'texelDemand', 'useSurfaceDevicePixelRatio', 'useSurfaceCaptureScale'],
      'motion': ['useSurfaceDriver', 'useSurfaceMotion', 'useCanvasFrame', 'createRestClock', 'useRestClock'],
    },
    advanced: {
      'engine': ['captureEngine', 'paintStats', 'captureAvailable', 'setCaptureEngine', 'htmlInCanvasEngine', 'createDomTextureSource', 'UnsupportedPlatformError'],
      'capture': ['inspectCapture'],
      'materials-three': ['useSurfaceFinishMaterial', 'waitForDrawPipelines', 'prebuildPipelines'],
      'glass': ['surfaceManualPresenter', 'readSurfaceFrameState', 'useSurfaceOutput', 'passMaterial'],
      'frame-surface': ['FrameSurface', 'useFrameTexture', 'createCanvasFrameSource'],
      'environment': ['bakeEnvironment', 'useBakedEnvironment', 'EnvironmentSourceError', 'takeRendererFrames'],
      'capture-transition': ['useCaptureTransitionEffect', 'createVisualCopy'],
      'motion': ['useCarriedMotion', 'drawsWithinLimit'],
    },
    gpu: {
      'engine': ['captureEngine', 'paintStats', 'supportsCapture', 'useCaptureSupport', 'useSurfaceBrowserRefusal', 'formatSurfaceStatusReason'],
      'handoff-gpu': ['Surface', 'SurfaceCanvas', 'getGpuHostStats', 'requestGpuFrame', 'settleGpuFrames', 'stepGpuFrame', 'matchDomPose'],
      'element-surface': ['ElementSurface', 'createVisualCopy'],
      'reveal': ['SurfaceReveal'],
      'materials-gpu': ['createManifestDriver', 'unlitSurfaceManifest', 'createDynamicManifestDriver', 'createGpuDataTexture', 'useGpuDomTexture', 'importExternalVideoTexture', 'loadLtcTable', 'createSurfaceLight'],
      'device-loss': ['simulateGpuDeviceLoss'],
      'renderer-switch': ['createPageTarget', 'usePageTarget'],
      'mapping': ['getCanvasViewport', 'cameraDistance', 'carryToPlane', 'planeScale', 'planeToScreen', 'screenToPlane', 'texelDemand', 'pixelGridSnap', 'useSurfaceDevicePixelRatio'],
      'motion': ['createRestClock', 'useRestClock'],
    },
    snapdom: {
      'engine': ['enableSnapdomCapture', 'snapdomCaptureEngine'],
    },
  },
  kernel: {
    chrome: ['chromeEquals', 'EDGE_LOOK', 'EMPTY_CHROME', 'measureSurfaceChrome', 'parseBoxShadow', 'resolveRadii', 'surfaceRadiusSd', 'warnOutlineOutside'],
    loading: ['keepLoading', 'lazyModule'],
    mapping: ['AFFINE_IDENTITY', 'affineIsMatchable', 'cameraDistance', 'carryToPlane', 'composeMatchableChain', 'deviceGridOffset', 'fitSurfaceView', 'parseTransformMatrix', 'pixelGridSnap', 'planeScale', 'planeToScreen', 'rectIsMeasurable', 'rectToNdc', 'roundDevicePx', 'sampleUvPosition', 'screenToPlane', 'SURFACE_ANCHOR_ATTRIBUTE', 'surfaceViewRegion', 'texelDemand'],
    paint: ['ALPHA_DISCARD_FLOOR', 'captureContext', 'captureMemoryChosen', 'captureWritesFilter', 'clampScale', 'clampTiers', 'controlsUnchangedSince', 'createCanvasFrameSource', 'createDomTextureSource', 'createInputWindow', 'createRasterizedSource', 'createSelectionColorReader', 'DEFAULT_TIERS', 'DENSITY_BAND', 'detectHtmlInCanvas', 'domTextureSourceOf', 'hasRunningMotion', 'HELD_PAGE_ATTRIBUTE', 'holdMotion', 'htmlInCanvasEngine', 'INPUT_EVENTS', 'INPUT_WINDOW_MS', 'isPageHoldTransition', 'isPageHoldWrite', 'isUnderPageHold', 'listenForRepaintSignals', 'matchMotion', 'matchMotionPairs', 'MAX_TEXTURE_EDGE', 'maxTier', 'openCaptureWrites', 'pageHeldAttributes', 'pageHoldWriting', 'PARKED_HOST_ATTRIBUTE', 'readMotionPoses', 'releaseMotion', 'replayPlacement', 'restoreScroll', 'rewindMotion', 'runningAnimations', 'seedTier', 'selectLodTier', 'setCaptureEngine', 'setPageHeld', 'setParkedHittable', 'setSurfaceHeld', 'stopMotionAt', 'storeForBox', 'tiersInRange', 'UnsupportedPlatformError', 'uploadNeedsRealloc', 'withFieldText', 'withoutRestoredWrites', 'withPageHoldsLifted', 'withPrivateElement'],
    physics: ['composeFields', 'damping', 'detentField', 'hopImpulse', 'step'],
    pointer: ['ACTIVE_ATTR', 'bridgeHover', 'clearPointerState', 'createNativePointerRig', 'createPressClicks', 'createSurfacePose', 'deepestElementAt', 'followPress', 'forwardPointer', 'forwardWheel', 'guardPointerCapture', 'hasMirroredActive', 'hasMirroredHover', 'hasRelayedHover', 'HOVER_ATTR', 'isRelayed', 'isRelayedEvent', 'lastPointerPlace', 'nativeRideStyle', 'notePointerModality', 'onPressLost', 'pointerRouteDuties', 'pointerRouteHandoff', 'pointerSampleOf', 'poseOnScreen', 'relay', 'releasedSample', 'rendererCoversHost', 'routeFor', 'seedActiveFromPage', 'seedHoverFromPage', 'silenceHoverMove', 'surfaceCursorAt', 'surfacePose', 'trackDrag', 'trackFocusModality', 'trackPointerPlace', 'trackWheel', 'withHandTime', 'zIndexAbove'],
    transfer: ['captureWaitOver', 'createMotionCarrier', 'crossingAtRest', 'crossingCurve', 'crossingDraws', 'crossingDrive', 'crossingFrame', 'crossingPointer', 'crossingPresentation', 'crossingProgress', 'crossingRange', 'crossingRequest', 'CURRENT_CAPTURE_WAIT_MS', 'drawsBeforePaintWithinLimit', 'drawsWithinLimit', 'FRAME_STEP_CEILING_MS', 'frameStepMs', 'IDLE_RESUME_STEP_MS', 'LANDING_WAIT_MS', 'landingGroupUnready', 'landingWithheld', 'MAX_FRAMES_IN_FLIGHT', 'partSetEmpty', 'partSetExpect', 'partSetMissing', 'partSetRegister', 'presentationReceiptSatisfies', 'presentationRoute', 'projectedCover', 'readinessAtBirth', 'readinessPending', 'readinessProve', 'readinessReborn', 'readinessRegister', 'readinessSettled', 'readinessUnregister', 'surfaceAcquire', 'surfaceEpochCurrent', 'surfaceHolds', 'surfaceRelease', 'surfaceUnclaimed'],
  },
  uncovered: {
    root: {
      followPress: FOLLOW_PRESS_REASON,
    },
    advanced: {
      surfaceAnchorSet: 'the pure reader behind useSurfaceAnchorSet; the anchors section checks the same readings through the hook, so a direct call would check a second copy of them',
    },
    gpu: {
      followPress: FOLLOW_PRESS_REASON,
    },
    snapdom: {},
  },
}

/**
 * The registry modules each section renders, from the lab's byte-welded
 * reference copies (tests/registry checks the welds).
 */
export const STRESS_REGISTRY = {
  'materials-gpu': [
    'registry/materials: bleedGlow, fisheyeLens, flightCard, foil, glassRefract, lacquerLtc, selectionBead, suckCopy',
    'registry/materials: finishOpaque, finishLayered, finishTransmissive, through the finish prop',
    'registry/finishes',
  ],
  'materials-three': ['registry/finishes'],
  'glass': ['registry/glass'],
  'motion': ['registry/behaviors: spring'],
  'behaviors': ['registry/behaviors: compose, spring'],
} satisfies Partial<Record<StressSectionId, readonly string[]>>

/** Registry modules no section renders, with the reason. */
export const STRESS_REGISTRY_UNCOVERED = {
  'registry/materials: tiltShadow, vignette': 'the lab keeps no copy of either, and the lab imports registry code only through its welded copies',
  'registry/focus-orbit': 'a camera policy built on the public focus API rather than a feature of it; the focus section checks that API, and the Workspace scene runs the rig',
  'registry/materials: veilBand': 'its vertex stage covers the whole canvas, so in the canvas the stress cells share, a cell drawn after it that draws nothing still reads as drawn; the Veil scene draws it on a canvas of its own',
} as const satisfies Readonly<Record<string, string>>
