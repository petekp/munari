# The `/gpu` runtime

`@petepetrash/munari/gpu` draws Surfaces with WebGPU directly, without Three.js.
Install it as the [README](../README.md#zero-three-webgpu-gpu--petepetrashmunari-cli) shows.

Use `@petepetrash/munari/gpu` when your effects live on a WebGPU overlay
without a Three.js scene graph:

```tsx
import { Surface, SurfaceCanvas, supportsCapture } from '@petepetrash/munari/gpu'
import { foilManifest } from './materials/foil.material.gen'
import '@petepetrash/munari/style.css'
```

For a scrolling panel, put `<SurfaceCanvas>` inside the element with `overflow: auto`
and wrap the headings and material cards together.

`SurfaceCanvas.onReady` reports renderer startup. Use `Surface.onPresentationChange`
to observe a handoff. `Surface.onStatusChange` also reports why a requested
handoff is waiting or staying on the page. Branch on `status.reason`, a refusal
the author has to fix, or `status.waitingFor`, a wait that ends on its own. Use
`formatSurfaceStatusReason` for display. See the [fallback guide](native-fallback.md).

- `<Surface refresh="auto" | "manual" | "live" liveFallback="freeze" | "page" refreshKey={...} bleed={px} />`
  controls when captured DOM repaints (`'auto'` default repaints on input,
  layout, and subtree mutations; `refreshKey` triggers an explicit capture
  repaint; `liveFallback="page"` keeps live/video cards on native page DOM when
  snapDOM cannot follow live frames; `bleed` expands the quad apron beyond the
  content box), and `<SurfaceCanvas softwareRendering="page" | "allow" />` keeps
  content on plain DOM on software GPUs by default (`'allow'` opts software CI
  runners in).
- `createDynamicManifestDriver(manifest, slots, options?)` binds runtime dynamic DOM,
  data, or external video textures (`kind: 'external-texture'` via
  `device.importExternalTexture()`, imported per draw task for
  `texture_external` + `textureSampleBaseClampToEdge()`, with optional
  `fallback` matching `needsBackdrop`, `sampleViewFormat`, and vertex
  attributes when a frame is unavailable; custom offscreen passes on
  `<SurfaceCanvas onReady={renderer => ...}>` call
  `importExternalVideoTexture(renderer.device, video)` — or guard
  `readyState >= 2 && videoWidth > 0 && videoHeight > 0` + `try/catch` around raw
  `importExternalTexture` — in the task they submit) alongside static TypeGPU
  manifests. A shader that reads its video several times per pixel uses
  `kind: 'video-copy'` instead: the slot copies each new video frame once into
  an `rgba8unorm` texture and binds it as `texture_2d<f32>`, read with
  `textureSampleLevel()`, with the same colors, orientation and fallbacks.
- `<Surface textureRef={ref} drawInScene={false}>` shows one Surface's capture
  inside another material's draw. `ref.current.getView(renderer)` returns the
  capture's texture view, or `null` before its first upload, so it can fill a
  `createDynamicManifestDriver` slot's `getView`. With `drawInScene={false}`
  the Surface draws nothing itself: the draws that sample its texture present
  it. The sampling material must keep drawing the texture until the Surface
  lands, and must not write color while it lifts
  ([decision #95](decisions/sampled-surfaces.md#95)).
- `npx munari init`, `munari list`, `munari add <name>`, `munari compile`, and
  `munari check --deep` vendor any of the 14 starter shaders (`foil`,
  `flight-card`, `fisheye-lens`, `glass-refract`, `lacquer-ltc`, `veil-band`,
  `selection-bead`, `suck-copy`, and physical finishes) and compile custom
  `*.material.ts` shaders into zero-dep `*.material.gen.ts` manifests.
