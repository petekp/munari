---
name: munari
description: Build and review React interactions that combine retained HTML, Three.js scenes, and shaders with Munari.
---

# Munari

Use the smallest public API that owns the requested renderer relationship.
Munari's tagline is "HTML, 3D, and Shaders, Unified."

## Establish the source revision

Read the consumer's installed README/types or this checkout's README and
`docs/agent-workflow.md`. Superseded proposals remain in Git history; the
README and exports define current usage. The development checkout may be newer than a released
package. Read `docs/authoring.md` before writing captured markup.

Import only `@petepetrash/munari`, `@petepetrash/munari/gpu`,
`@petepetrash/munari/advanced`, `@petepetrash/munari/snapdom`, and
`@petepetrash/munari/style.css`. A missing export is a package concern, not a
reason to reach into private source files. Peers are `react` and `react-dom` 19+.
For Three.js scenes (`.` / `/advanced`), `three` ~0.186.1, `@react-three/fiber`
^9.8.1, and `@types/three` ~0.186.0 are required peers (`three`, R3F, `@types/three`,
and `@zumer/snapdom` are optional when using `@petepetrash/munari/gpu`). npm saves
`three@~0.186.1` as `^0.186.1`, so restore the tilde in `package.json`.

## Zero-Three WebGPU (`/gpu`) & `@petepetrash/munari-cli`

Prefer `@petepetrash/munari/gpu` when effects do not require a 3D Three.js room:

- `<SurfaceCanvas id? frameloop?: 'demand'|'always'|'manual' (default 'demand') pointerMode?: 'scene'|'surfaces' fov? overscan? softwareRendering?: 'page'|'allow' lighting? onReady? onRendererLost? />`
- `<Surface canvasId? target? inScene? exclusive? size? refresh?: 'auto'|'manual'|'live' liveFallback?: 'freeze'|'page' refreshKey? pointerRoute?: 'relay'|'auto' bleed? shadow? finish? material? uniforms? onFrame? onPresentationChange? onStatusChange? />`
- Keep the native action available until its renderer or presentation is ready. Use `SurfaceCanvas.onReady` when the action itself requests the scene. Use `Surface.onPresentationChange` when the action requires a Surface already shown in the scene.
- Pass `target={pageTarget}` (from `createPageTarget` / `usePageTarget`, exported from `/gpu`) to move one retained DOM tree across changing layout slots without duplicating markup or losing input focus; idle surfaces (`inScene={false}`) allocate zero capture/GPU sources and cross via a write-free Stage-1 warm-up (keeping the live DOM node interactive on the page with a synced capture snapshot until Stage-2 `moveRetained` handoff + `:hover`/`:active` seeding) to Stage-2 receipt with no `flushSync`.
- `pointerRoute` defaults to `"auto"`: planar exclusive `html-in-canvas` surfaces get native browser hit-testing and text selection, falling back automatically to `'relay'` when deformed, edge-on, occluded, or under snapDOM. Pass `pointerRoute="relay"` to forward synthetic pointer events instead.
- `lighting` uses one uniform point-key rig across surfaces and shadows (`lighting="none"` disables cast shadows); vertex-deforming `*.material.ts` shaders emit `deformsVertices` at compile time and automatically route through the blurred silhouette shadow path.
- `createDynamicManifestDriver(manifest, slots, options?)` + `useGpuDomTexture` / `createGpuDataTexture` bind runtime DOM, data, or external video textures (`kind: 'external-texture'` importing `HTMLVideoElement | VideoFrame` per draw task via `device.importExternalTexture()`, with `options.fallback` matching `needsBackdrop`/`sampleViewFormat`/attributes when unready; custom offscreen passes on `<SurfaceCanvas onReady={(renderer) => ...}>` call `importExternalVideoTexture(renderer.device, video)` or check `readyState >= 2 && videoWidth > 0 && videoHeight > 0` inside `try/catch` before raw `importExternalTexture` in the task they submit) alongside static manifests. A shader that reads its video more than once per pixel uses `kind: 'video-copy'` instead. That slot copies each new frame once into an `rgba8unorm` texture, bound as `texture_2d<f32>` and read with `textureSampleLevel()`, with the same colors, orientation and fallbacks. Each extra read through `texture_external` costs 11 to 14 times as much as a read from the copy. `stepGpuFrame` / `settleGpuFrames` drive deterministic `frameloop="manual"` frames.
- Install dev dependency `@petepetrash/munari-cli` (`munari init/list/add/compile/check`) to vendor starter presets or compile `*.material.ts` shaders (`@petepetrash/munari-cli/author`) into zero-dep `*.material.gen.ts` manifests.

## Starter

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

enableSnapdomCapture() // snapDOM where HTML-in-canvas is absent; needs @zumer/snapdom

function Card() {
  const [count, setCount] = useState(0)
  return (
    <div style={{ width: 320, height: 200, background: '#fff', color: '#111' }}>
      <button onClick={() => setCount(count + 1)}>Count {count}</button>
      <input placeholder="type here" />
    </div>
  )
}

export function App() {
  const [inScene, setInScene] = useState(false)
  return (
    <>
      <button style={{ position: 'fixed', top: 8, right: 8, zIndex: 30 }} onClick={() => setInScene(v => !v)}>
        {inScene ? 'Return to page' : 'Show in scene'}
      </button>
      <Surface inScene={inScene}><Card /></Surface>
      <SurfaceCanvas pointerMode="surfaces" style={{ position: 'fixed', inset: 0, zIndex: 20 }} />
    </>
  )
}
```

The card keeps its count and input value across the toggle. Give the content
root a fixed size. HTML-in-canvas is enabled by default in Chrome 157+ (older
Chrome needs `--enable-features=CanvasDrawElement` or an origin trial token);
other browsers need `enableSnapdomCapture()`. `<SurfaceCanvas>` skips software
GPUs cleanly by default (`softwareRendering="page"`; pass `"allow"` only in
software CI/tests), and passing `liveFallback="page"` alongside `live` keeps
animated/video content native when an engine cannot follow live frames.

With no usable engine, `useSurfaceStatus()` returns `supported: false`,
`engine: null` and `reason: 'capture-unavailable'`. In development a `Surface`
asked for the scene logs that code's sentence once with a `[munari] ` prefix. The content stays native.
`engine` is `'html-in-canvas'` or `'snapdom'` when one can run.

`style.css` ships four rules. Children of `.ui-layer`, the transparent portal
container of a floating Surface (typography without an opaque background), take
pointer events. A span page slot is `display: inline-block`. A
`data-munari-gpu-pass-through` wrapper passes hits through. Content marked
`data-munari-reveal` stays transparent and ignores the pointer for 1.5 s, unless
focus is inside it.
The rest is a contract for your CSS. Put nothing on `.ui-root`: the
library parks that container beside the page slot, so the drawn copy inherits
what the page copy inherits, and a rule on `.ui-root` would change only the
drawn copy. Style the content root or an ancestor of the Surface. A hit test
never reaches the captured tree, so every `:hover` and `:active` rule must also
match `[data-hover]` and `[data-active]`. Exclude `[data-pointer-focus]` from
`:focus-visible` rules.

## Renderer and materials

`SurfaceCanvas` renders with Three's `WebGPURenderer`. It falls back to WebGL 2
where the browser has no WebGPU adapter. Neither accepts GLSL, so do not write
`ShaderMaterial` or `onBeforeCompile`. Write custom materials as TSL node
materials.

- A DOM texture uploads premultiplied with `NoColorSpace`, so a sample is the
  page's premultiplied sRGB value (decisions #5). A node material masks it with
  `applyCornerMask` and returns it through `encodedOutput`, or decodes it with
  `decodeSurfaceColor` and returns through `premultipliedOutput`. A stock
  material cannot decode.
- A translucent material sets `premultipliedAlpha: true`.
- A custom `outputNode` returns its color through `premultipliedOutput`
  (premultiplied linear color) or `encodedOutput` (premultiplied sRGB color),
  both from `@petepetrash/munari`.
- `Surface.Mesh material` takes an element or a material instance. A
  material that shows the capture is a component calling `useSurfaceNodes()`
  that returns `<primitive object={m} attach="material" />`; the slot does not
  apply the capture for you.
- `gl` takes `WebGPURendererParameters` without `canvas`. Set
  `gl={{ antialias: false, depth: false }}` when the canvas needs neither.

## Capture engines

HTML-in-canvas is the default. For other browsers, install `@zumer/snapdom` and
call `enableSnapdomCapture()` from `@petepetrash/munari/snapdom` once, before
the first `Surface` mounts. Pass `{ always: true }` to force snapDOM.

Pass `live` to `Surface` or `CaptureContent` when its DOM or CSS changes on its
own: an animation, a clock, or props/data that arrive after mount. Without `live`,
both engines follow only user input, layout, fonts, images, transition ends, and
`useSurfaceRefresh()`, and freeze CSS/Web Animations while in the scene. With
`live`, HTML-in-canvas accepts every compositor paint. snapDOM ignores a
Surface's `live` and holds its content still in the scene by default
(`liveFallback="freeze"`); pass `liveFallback="page"` alongside `live` (or
`refresh="live"` on `/gpu`) when animated or `<video>` content should stay on
native page DOM with zero capture sources on snapDOM. `CaptureContent`
with `live` re-captures there at most ~4 times a second.

Call `useSurfaceRefresh()` after canvas drawing. It returns a capture-request function for the enclosing
Surface; pass a handle to select another Surface. Keep `live` enabled for ongoing
motion. Refresh synchronizes retained copies before capture; readiness and
presentation still require real draws. A caller-owned canvas can instead publish
complete frames through `createCanvasFrameSource` and `FrameSurface`.
For a directly captured scene source, refresh can also wake a script-created
Web Animation. A page-preparation copy does not clone those animations.

## Choose the relationship

- `<Surface inScene={boolean}>` contains one existing HTML/React component.
  Its local state, uncontrolled values, focus, and selection stay on that instance.
  The supplied flat mesh matches the page; motion and visual effects remain
  application code. Inside a Surface, `Surface.Mesh` defaults to
  `placement="match-dom"`: a unit plane one world unit in front of the camera,
  sized to the page rect. A transformed parent `<group>` moves it relative to that
  camera, not the page, and can put it behind the camera, where it vanishes with
  no warning while status reports `presentation: 'scene'`. To pose the mesh
  yourself, pass `placement="manual"`. The default geometry is a 1 by 1 plane, so
  pass `geometry={<planeGeometry args={[width, height]} />}` for CSS-pixel
  units, and use `cameraDistance(viewportHeight, fov)` from `/advanced` for a
  camera where one world unit is one CSS pixel at z = 0. Written inside a scene
  (`Surface.Scene`, `SceneSurface`), a mesh defaults to `manual`.
- For custom scenes, use `Surface.Root`, `Surface.HTML`, `Surface.Scene`, and
  `Surface.Mesh`. HTML parts have distinct names. Meshes select a part and can
  use named `Surface.Anchor` boxes from its painted generation.
- `SceneSurface` draws HTML that belongs in the scene. Its explicit `size` is
  CSS pixels; the convenience mesh is one world unit high with the same aspect
  ratio. Use its `.Root`, `.HTML`, and `.Mesh` form for custom scene geometry.
- `useElementCapture()` returns a callback ref and frame identity for native HTML
  that stays in place. It can capture an element, body, or html with appropriate
  exclusions. Its copy follows the user's input, layout, fonts and `refresh()`;
  pass `live` to follow every mutation and running animation. `CaptureContent` supplies separate React children or a detached
  element to a capture handle. It requires explicit dimensions.
- `useCaptureTransition()` returns a handle whose `start(target, update)` runs a
  synchronous update behind a capture of `target` once the canvas effect draws
  it. Without an effect, for a disconnected target, or under reduced motion
  unless created with `reducedMotion: 'play'`, it runs at once. Call
  `finish()` before a change that must not wait. The effect calls the provisional
  `useCaptureTransitionEffect` from `/advanced` and spreads its `cover` on the
  mesh that draws every run.
- `SurfaceCanvas` owns the renderer, camera, lights and surrounding R3F scene.
  Keep it mounted while needed. `pointerMode` defaults to `"scene"`, which
  takes pointer input over the whole canvas, so a full-viewport canvas blocks the
  page. Use `"surfaces"` for an overlay: the canvas is transparent to the pointer
  except over Surface meshes, which also cover page controls beneath them.
  Flight must keep frames through its own physics even after the handoff settles.

`SurfaceCanvas` draws only when something asks for a frame, so an idle page
costs no GPU time. Captures, Surface motion, resizes and handoffs ask for their
own. An animation runs in `useCanvasFrame`, whose `delta` is the canvas's frame
step (at most 1/30 s after an idle canvas), and calls `state.invalidate()`
while it moves. R3F's global `invalidate()` throws on a canvas with no renderer yet. Motion that plays
while nobody uses the page, such as a drift, reads `time()` from a
`createRestClock()` clock, and `useRestClock(clock)` inside the canvas keeps it
drawing until that motion rests: 5 s after the last input, over a 1 s fade-out.
Input animations keep wall time. A scene that must draw on every refresh passes
`frameloop="always"`.

```tsx
import type { RefObject } from 'react'
import { MathUtils, type Mesh } from 'three'
import { useCanvasFrame } from '@petepetrash/munari'

function useDial(mesh: RefObject<Mesh | null>, target: number) {
  useCanvasFrame((state, delta) => {
    const dial = mesh.current
    if (!dial) return
    dial.rotation.y = MathUtils.damp(dial.rotation.y, target, 6, delta)
    if (Math.abs(target - dial.rotation.y) > 1e-4) state.invalidate()
  })
}
```

One unnamed canvas is the default. Use `canvasId` on `Surface`, `Surface.Root`, or
`SceneSurface.Root` to select a named `SurfaceCanvas`; the host keeps its `id` prop.
Several hosts need distinct IDs and explicit page associations. Reusable client
components can use `useId`; independent SSR
roots require distinct matching `identifierPrefix` values or document-unique IDs.
A scene-side Surface belongs to its enclosing canvas and rejects conflicting IDs.

Use `usePageTarget` or `createPageTarget` when a retained component returns to
changing React layout parents. Keep its Root at a stable React position; attach
the target ref to the current page slot. A normal fixed-slot handoff needs none.

## Read intent, hold and motion separately

`useSurfaceStatus(handle?)` (root) and `Surface.onStatusChange` (`/gpu`) report
one status: author `requestedInScene`, accepted `presentation`
(`page`, `scene`, or null), `sceneReady`, `isTransitioning`, `engine`
(`'html-in-canvas' | 'snapdom' | null`), `supported`, `reason` (a refusal code
or null) and `waitingFor` (a wait code).
`formatSurfaceStatusReason(code)` gives display text. Callbacks use the same presentation vocabulary; motion
completion and string driver targets use page or scene.

`useSurfaceProgress().get()` and driver inputs are raw 0..1 motion. `.eased()`
is explicitly curved. `useSurfaceDriver(step, handle?)` returns the wanted raw
progress; `useSurfaceMotion(step, handle?)` uses position and a numeric 0/1 target.
The protocol still owns preparation, the actual presentation draw, and release.
Hooks without a handle read the nearest Surface identity across the renderer trees.

`useSurfaceBeforeRender` belongs inside a Mesh. After frame pose writers and
world-matrix updates, it reports the actual draw camera and render target. It
can run several times in one animation frame. Advance physics in the frame step;
update companions in this callback. `canvasMayDraw` is permission for that pass,
not an accepted presentation receipt. Put shared cameras/lights at canvas scope.

An always-declared `Surface.Scene` retains its children through preparation,
reversal, return and cleanup. It does not retain a caller-owned host. A missing
host or preparation input waits without perpetual renderer claims; development
warns once after ten seconds without changing state or calling onError. A
scene declared before its first request is valid and stays quiet.

## Input and paint contracts

- Ordinary handoff HTML stays native when capture or its renderer is unavailable.
  Use `supportsCapture()` to check capture capability. Use the accepted presentation
  to choose between the native and scene paths of an action, so it can finish
  while the page holds the content. A SceneSurface needs its own native fallback when necessary.
- Page-owned preparation leaves the live instance on the page and captures a copy.
  It borrows the instance through a native rig only when focus is inside the
  content or a selection intersects it. An inert clone then reserves layout.
- The default `pointerRoute="auto"` lets the browser hit-test the drawn element
  for trusted events and real caret and selection, but the mesh `onPointer*` props
  do not fire. `pointerRoute="relay"` forwards synthetic events: clicks, typing
  and hover reach the DOM, and the `Surface.Mesh` `onPointer*` props fire.
  `Surface.Mesh` has no `onClick` because the browser click after a press on a
  Surface is swallowed; use `onPointerUp`. `onDoubleClick` and `onContextMenu`
  fire. snapDOM always relays. Multiple interactive poses of one source all
  use relay. Unknown/replaced/deformed geometry and authored raycasts use relay.
  Disabled or inert scene sources take no input.
- While a Surface is in the scene, the page can still hold an `inert`,
  `aria-hidden` copy of its content that reserves layout and keeps the state it
  had at the lift. The live instance is parked in the canvas host. In tests and
  queries, use the copy that is not inside `[inert]`.
- Keep the content root sized by its layout; animate inner wrappers, not root
  opacity/transform. Do not use CSS mask-image inside captured content. Provide
  hover/active attribute twins. Read the full authoring constraints.
- Frame dimensions, texture and anchors belong to the same paint generation.
  Captured textures are borrowed; their owner disposes them after all usage ends.
- Canvas and capture resolution follow native display density by default, including
  display and zoom changes. Explicit resolution limits trade quality for cost.
  Stationary flat meshes use the pixel-grid correction at draw time; read their
  rendered matrix in companion callbacks and leave physics transforms continuous.
- A manual mesh supplies a proxy. `/advanced` manual presentation must register
  required parts and report actual eligible draws. `sampledParts` belongs on
  the mesh that samples and draws those sources, never on an invisible proxy.

## Verify the behavior

In a source checkout, follow `AGENTS.md` for test layout and retention rules.
Run the relevant behavioral tests, four typechecks, lint and package build.
Browser checks are serial. Select the gate that measures the affected behavior;
require actual enhanced capability and test a separate no-flag profile.
A zero-exit skip is not a pass. Inspect real pixels and input alongside status.
Use native display density in visible Chrome checks. Run explicit lower/higher DPR
comparisons headlessly, and use `probe:sharpness` for a measured native-HTML reference.

`instruments/api-all-demos/README.md` lists the hardening probes and their bounded
cost/pixel budgets. Measurements belong in runnable instruments and decisions;
changing a law changes its contract in the same commit. Preserve unrelated work
and the repository's explicit CI/deployment/scope approval rules.
