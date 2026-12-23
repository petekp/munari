# Changelog: 0.7.x

Newer releases are in [CHANGELOG.md](../CHANGELOG.md).

## 0.7.1 — 2026-11-30

Ships the `0.7.0` release on npm (`@petepetrash/munari@0.7.1` and
`@petepetrash/munari-cli@0.7.1`) after an interrupted publish session
reserved `0.7.0` on the registry. See the `0.7.0` notes below for all
changes.

## 0.7.0 — 2026-11-29

Upgrading from 0.6.x: `<SurfaceCanvas>` now skips software/fallback GPUs cleanly
by default (`softwareRendering="page"`), and manual GPU/capture probes were
replaced by declarative props. Removed `supportsHardwareAcceleration()`,
`useHardwareAcceleration()`, deprecated `supportsSurfaces` /
`useSurfaceSupport` aliases, and curated `detectHtmlInCanvas` exports from
`@petepetrash/munari` and `@petepetrash/munari/gpu` (`detectHtmlInCanvas` stays
on `@petepetrash/munari/advanced`).

### Added

- **`liveFallback?: 'freeze' | 'page'` on `<Surface>`** (`@petepetrash/munari`
  and `@petepetrash/munari/gpu`, default `'freeze'`): keeps `refresh="live"` /
  `live` Surfaces on native page DOM (with zero capture sources allocated) when
  the active capture engine has `honorsSurfaceLive === false` (snapDOM), while
  still animating in Chrome HTML-in-canvas.
- **`softwareRendering?: 'page' | 'allow'` on `<SurfaceCanvas>`**
  (`@petepetrash/munari` and `@petepetrash/munari/gpu`, default `'page'`): probes
  for software/fallback GPUs before booting the renderer — `/gpu` checks WebGPU
  `info.isFallbackAdapter` before downloading `gpuEngine`, and Three checks both
  `info.isFallbackAdapter` and WebGL 2 `failIfMajorPerformanceCaveat: true`
  without triggering uncaught `reportError`. Pass `softwareRendering="allow"`
  where software CI runners (e.g. SwiftShader) should render.
- **`captureEngine()` on `@petepetrash/munari/gpu`**: exported directly on the
  zero-Three entry alongside `SurfaceLiveFallback` and
  `SurfaceSoftwareRendering` types.

### Fixed

- **Degraded `/gpu` `<SurfaceCanvas>` capture-source teardown**: when
  `<SurfaceCanvas>` degrades (software GPU skipped, WebGPU unavailable, or fatal
  device loss), `GpuHost` notifies `useSurfaceResidency` so child `<Surface>`
  components immediately tear down any active `DomTextureSource` instances
  instead of keeping capture canvases in the DOM.

### Changed

- Updated `apps/lab`, `instruments/`, `README.md`, `llms.txt`, `AGENT_PROMPT`,
  `SKILL.md`, `docs/decisions/capture.md`, `docs/capture-engines.md`,
  `docs/native-fallback.md`, `docs/observing-a-surface.md`, and
  `docs/testing-and-troubleshooting.md` for `softwareRendering` and
  `liveFallback`.
- Re-baselined payload budgets in `instruments/payload/budgets.json` for
  `gpuSurface`, `lazyCanvas`, and `surface`.
