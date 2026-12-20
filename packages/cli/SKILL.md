---
name: munari-gpu
description: Author TypeGPU WebGPU materials, compile zero-dependency manifests, wire retained-DOM SurfaceCanvas/Surface scenes, and verify transitions with frameloop="manual".
---

# Munari GPU Material & Surface Authoring

Write real WGSL shaders in TypeScript, compile them AOT with `munari compile`, and drive interactive DOM-to-WebGPU `Surface` transitions verified pixel-by-pixel with deterministic `manual` frames.

## 1. Discover Existing Materials & Runtime API

```bash
munari init            # initialize munari.json in a project
munari list            # shows [gpu], [shared], or [three] runtime per entry
munari info --json     # exports, compiled files, frameloop="manual" API, frameUniforms
munari add <name>      # vendor a starter shader (e.g. foil, flight-card, glass-refract)
```

## 2. Author a `*.material.ts` Shader

Default-export `defineGpuMaterial(...)` (or `defineManifestMaterial({ name, vertex, fragment, uniforms?, needsBackdrop?, deformsVertices? })` when writing custom vertex/fragment passes outside `[0,1]` into `bleed`, setting `deformsVertices: true` if your vertex shader displaces positions). Inside `defineGpuMaterial`, `shade(ctx)` takes and returns **straight linear RGB + alpha** while Munari applies `sampleSurfaceLinear`, `surfaceCornerMask`, `srgbOetf`, premultiply, and discard (`alpha < ALPHA_DISCARD_FLOOR`, half an 8-bit level; a custom pass that discards imports it from `@petepetrash/munari-cli/author`).

```ts
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineGpuMaterial,
  sampleBackdropLinearLod,
  SurfaceFragmentIn,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

const uniformsSchema = d.struct({ strength: d.f32, tint: d.vec3f })
const layout = createMaterialUniformLayout(uniformsSchema)

export default defineGpuMaterial({
  name: 'custom-finish', // `munari compile` emits `export const customFinishManifest`
  needsBackdrop: false, // set true + sampleBackdropLinearLod(...) for refraction/blur
  animated: false, // true requests continuous ticks even when `frameloop="demand"`
  uniforms: { schema: uniformsSchema, layout, initial: { strength: 1, tint: d.vec3f(1, 1, 1) } },
  shade: tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
    'use gpu'
    const f = surfaceLayout.$.frame
    const u = layout.$.u
    const timeSec = f.camera.z
    // ctx: uv(vec2f, [0,1] card box, Y-up 0=bottom..1=top; extends across bleed), color(vec3f linear),
    // alpha(f32), worldPos(vec3f), worldNormal(vec3f), localNormal(vec3f), screenPos(vec4f top-down px).
    const lit = ctx.color.mul(u.tint).add(std.max(ctx.worldNormal.z, 0.0) * 0.02 * u.strength)
    return d.vec4f(lit, ctx.alpha)
  }),
})
```

`surfaceLayout.$.frame` (`272 B`): `mvp: mat4x4f`, `modelWorld: mat4x4f`, `size: vec2f` (card px), `viewport: vec2f` (canvas px), `radii: vec4f` (`[tl, tr, br, bl]` px), `camera: vec4f` (`[cameraZ, dpr, timeSec, dtSec]`), `keyPos: vec4f` (`[sceneX, sceneY, sceneZ, brightness]`), `keySize: vec4f` (`[w, h, envIntensity, rimBrightness]`), `rimDir: vec4f`, `uvRect: vec4f` (`[0, 0, 1, 1]`), `_r1: vec4f` (`[deformed, cornersCarried, shareX, shareY]`), `paintOrigin: vec4f` (`xy`: where the box starts in the texture). Read the capture through `sampleSurface`, which applies the share and `paintOrigin`, or pass the uv through `surfaceTextureUv` before a `textureSampleLevel` of `tex`. The texture holds a pad around the box for the root's outline and CSS shadow, so a raw read of `tex` at the uv reads the wrong texels, and `munari check` fails it. A custom vertex stage must pass the uv at `@location(0)`: Munari runs it a second time to draw that pad.

Backdrop (`needsBackdrop: true`): `sampleBackdropLinearLod(ctx.screenPos.xy.div(f.viewport), lod)` -> linear `vec4f(rgb, alpha)`. LTC area lighting: `createLtcMaterialLayout(schema)` + `ltcEvaluate`.

## 3. Compile & Verify Artifacts

```bash
munari compile         # compiles *.material.ts -> sibling *.material.gen.ts exporting <camelName>Manifest
munari check --deep    # checks manifest freshness, ABI hashes, and TypeGPU warnings
```

With no file arguments, both search the current folder for `*.material.ts`. The search always skips `node_modules`. In a Git work tree it also skips what Git ignores; outside one, or without Git, it skips `dist` and `.git`. A named file is always used.

Import the generated manifest by its camelCased name: `import { customFinishManifest } from './customFinish.material.gen'`.

## 4. Wire `<SurfaceCanvas>` & `<Surface>` (`@petepetrash/munari/gpu`)

```tsx
import {
  SurfaceCanvas,
  Surface,
  captureEngine,
  createPageTarget,
  createSurfaceLight,
  supportsCapture,
  useCaptureSupport,
  paintStats,
  requestGpuFrame,
  getGpuHostStats,
  stepGpuFrame,
  settleGpuFrames,
} from '@petepetrash/munari/gpu'
```

- **Tree & transitions**: wrap native headings and material cards that scroll together in `<SurfaceCanvas id="main">`. In a scrolling panel, put that wrapper inside the element with `overflow: auto` and let it grow with the content. Munari limits the canvas to the viewport plus `overscan` on each side. With the default `overscan`, `match-dom` Surfaces wake within 640 CSS px of the viewport and release their GPU resources beyond 960 CSS px. Place `<Surface inScene={bool}>` inside `<SurfaceCanvas>` (or pass `canvasId="main"`). Toggling `inScene` drives the frame context's `phase` `'page' -> 'lifting' -> 'gl' -> 'landing' -> 'page'` and its `presentation` (`'page' | 'scene'`). Pass `target={createPageTarget()}` for write-free `exclusive` crossings (`target.ref` holds the slot box). `<SurfaceCanvas>` skips software GPUs cleanly under default `softwareRendering="page"`; pass `liveFallback="page"` alongside `refresh="live"` when animated/video cards should stay native on engines without live frame tracking (snapDOM). `useCaptureSupport()` / `supportsCapture()` check engine availability for canvas-only gestures.
- **`SurfaceCanvas`**: `id?`, `frameloop?: 'demand' | 'always' | 'manual'` (default `'demand'`), `pointerMode?: 'scene' | 'surfaces'`, `fov?: number` (default `42`), `overscan?: number` (default `320` CSS px scroll window padding; `-1` disables windowing & proximity hibernation), `softwareRendering?: 'page' | 'allow'` (default `'page'`; pass `'allow'` only for software CI/tests), `lighting?: 'studio' | 'none' | { key?: SurfaceLight | KeyLight, rim?, environmentIntensity? }`.
- `SurfaceCanvas` draws only when something asks for a frame. Captures, Surface motion, lights and resizes ask for their own. A Surface's `onFrame` keeps frames coming for as long as it returns `true`. `requestGpuFrame(id)` asks for one frame after outside state changes. A scene that never stops moving passes `frameloop="always"`. This canvas has no R3F `invalidate()`.
- **`createDynamicManifestDriver(manifest, slots, options?)`**: binds runtime DOM (`useGpuDomTexture`), data (`createGpuDataTexture`), or external video textures (`kind: 'external-texture'` calling `device.importExternalTexture()` in the draw task for WGSL `texture_external` + `textureSampleBaseClampToEdge()`, with `options.fallback` matching `needsBackdrop`/`sampleViewFormat`/attributes when unready; custom passes on `<SurfaceCanvas onReady={(renderer) => ...}>` call `importExternalVideoTexture(renderer.device, video)` or check `readyState >= 2 && videoWidth > 0 && videoHeight > 0` inside `try/catch` before raw `importExternalTexture` in the task they submit). A shader that reads its video more than once per pixel uses `kind: 'video-copy'` instead. That slot copies each new frame once into an `rgba8unorm` texture for WGSL `texture_2d<f32>` + `textureSampleLevel()`, with the same colors, orientation and fallbacks. Each extra `texture_external` read costs 11 to 14 times as much as a read from the copy. `kind: 'surface-texture'` binds a `/gpu` Surface's `textureRef` and, with `boxUniform: '<vec4f field>'`, writes its `boxRect()` into that uniform; the driver's values then omit that field.
- **`createSurfaceLight({ x?, y?, z?, brightness?, size?: [w, h], follow?: 'pointer' })`**: client CSS px key-light handle; pass via `lighting={{ key: light }}` and mutate with `light.set(...)` without React re-renders.
- **`Surface`**: `canvasId?`, `inScene?`, `exclusive?`, `target?`, `pointerRoute?: 'relay' | 'auto'`, `size?: [w, h]` (DOM-measured if omitted), `refresh?: 'auto' | 'manual' | 'live'` (default `'auto'`), `liveFallback?: 'freeze' | 'page'` (default `'freeze'`), `refreshKey?`, `bleed?: number | [bx, by]` (px), `shadow?: boolean | { opacity?, blur?, spread?, elevationScale?, color? }`, `finish?: SurfaceFinish`, `material?: MaterialManifest<T>`, `uniforms?: T`, `onFrame?: (ctx) => boolean | void`, `onPresentationChange?: (p) => void`.
- **Capabilities & telemetry**: `supportsCapture()` checks capture availability. `SurfaceCanvas.onReady` reports renderer startup. Choose the native path for an action until `Surface.onPresentationChange` reports `'scene'`. Use `Surface.onStatusChange` for a Surface’s refusal code (`reason`) or wait code (`waitingFor`), and `formatSurfaceStatusReason` for display text. `paintStats()` and `getGpuHostStats(id)` report work, and `requestGpuFrame(id)` schedules a frame.
- **Pointer events**: in `'scene'` mode, HTML child handlers (`onPointerDown`, clicks) receive relayed synthetic events (`isTrusted === false`), while `window` sees native events.

## 5. Inspect Transitions Deterministically in Chrome (`manual` Mode)

1. Mount `<SurfaceCanvas id="inspect" frameloop="manual">`.
2. Both helpers are **synchronous**: `stepGpuFrame('inspect', dtMs)` returns `{ stepped, renderCount, elapsedMs, workClaims }`; `settleGpuFrames('inspect', { dtMs: 16, maxSteps: 90 })` steps until `workClaims === 0` and returns `{ steps, settled, renderCount, elapsedMs, workClaims }`.
3. Capture Chrome WebGPU keyframes across lift, landing handoff, and post-return HTML rest (`0` pixel diff after return).
