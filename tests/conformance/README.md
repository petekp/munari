# Kernel tests

These suites check the kernel's intended behavior. Run them with `npm test -- tests/conformance`. They use stand-ins, so a pass says nothing about browser rendering or native input. The [retention rules](../../AGENTS.md#conformance) apply to every case.

| Layer | Behavior | Suites |
|---|---|---|
| mapping | Coordinates, camera projection, pixel alignment, and anchors | `camera`, `densityIdentity`, `domRect`, `pixelGrid`, `projectedDensity`, `surfaceAnchors`, `uvSampling` |
| paint | Capture scheduling, frame identity, storage, paint placement, page changes, and motion and page holds | `ancestorMotion`, `capabilityProbe`, `captureEngineParking`, `captureEngines`, `captureFrameWait`, `captureLoss`, `captureMemory`, `capturePad`, `captureRecut`, `captureWrites`, `contentChanges`, `domTextureSourceOf`, `frameSource`, `handPace`, `htmlInCanvas`, `inputWindow`, `lodTier`, `mediaFit`, `motionHold`, `pageHold`, `paintCallbackSafety`, `paintStats`, `pressedLook`, `rasterizedResettle`, `rasterizedSchedule`, `replayPlacement`, `restoredWrites`, `settledLook`, `sourceSelection`, `storeCaret`, `textureStorage`, `unseenAttributes` |
| pointer | Input targets, provenance, routing, and native policy | `fingerPressLook`, `followPress`, `forwardEdgeCases`, `forwardEvents`, `forwardPress`, `forwardPressCount`, `forwardPressFocus`, `forwardPressText`, `forwardSelect`, `forwardSlider`, `forwardTap`, `forwardWheel`, `nativePressLost`, `nativeTapAfterClose`, `paintStack`, `pointerRoute`, `pressClick`, `relayDuplication`, `relayProvenance`, `relaySynthetic`, `relayTime`, `relayTripwire`, `routeParity`, `selectUnderMouse`, `surfaceDrag`, `surfacePose` |
| transfer | Renderer holds, presentation evidence, landing order, and motion | `choreography`, `crossing`, `crossingDrive`, `frameStep`, `landing`, `landingOracle`, `motionCarrier`, `presentation`, `surfaceIdentity`, `surfaceReadiness` |
| chrome | Borders, radii, and shadows measured from HTML, and how far running animations carry them | `animationReach`, `surfaceChrome` |
| physics | Physical control behavior | `physics1D` |
| loading | Code downloaded on demand, its retries and its error report | `lazyModule` |

Some suites test a contract shared by several modules:

| Suite | Contract owner |
|---|---|
| `mapping/densityIdentity` | `mapping/camera.ts`: pixel demand and plane size agree |
| `paint/capabilityProbe` | `paint/htmlInCanvas.ts`: capture capability detection |
| `paint/captureEngines` | `paint/rasterizedSource.ts` and the shared capture ledger |
| `paint/paintStats` | Capture counts, errors, and source disposal |
| `pointer/relayDuplication` | `pointer/relay.ts`: independent event streams do not interfere |
| `pointer/relayTime` | A relayed event carries the time of the hand's event, and its own time when there is none |
| `pointer/relayTripwire` | Static dispatch sites remain in the relay module; actual delivery is tested separately |
| `pointer/relaySynthetic` | Event provenance survives React's event wrapper |
| `pointer/routeParity` | Route policy and relay behavior; native caret placement needs a browser |
| `transfer/choreography` | `transfer/crossing.ts`: interval and pulse curves |

A file that needs a document declares `// @vitest-environment happy-dom`. `paint/captureEngines` runs the same rules against every engine. [Browser checks](../../instruments/README.md) cover capture pixels, native selection and compositor timing. [Where tests live](../../AGENTS.md#where-tests-live) says where the other tests go, and [decision #2](../../docs/decisions/project.md#2) records the test policy.
