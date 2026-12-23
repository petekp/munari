# @petepetrash/munari

**HTML, WebGPU, and 3D Shaders, Unified.**

Munari lets React content render in WebGPU or Three.js while keeping its original
DOM and interactive state. It captures the HTML, keeps its texture current as the
user works with it, routes input, and coordinates the handoff between page and
scene. Munari is additive. You build each component once in HTML and CSS, and wherever effects can't run, the page shows that same HTML. The project is named for the Italian designer and artist Bruno Munari.

## Start with an AI agent

Copy this prompt into Claude Code, Cursor, Codex, or any coding agent (add what you want to build if you already have an idea):

```text
Help me set up Munari (`@petepetrash/munari`) in this project and build my first working interaction.

1. Inspect the repo first (silently): check `package.json`, package manager, React version (`>= 19` required), bundler/SSR setup, and whether `three` is already installed. If React is `< 19` or absent, flag that before installing anything.
2. Clarify only what's missing: if I already described what I want, proceed directly to setup. Otherwise ask 2–3 short questions:
   - What UI element or effect I want (e.g., card tilt/lift, glass/foil/physical finish, custom shader, or HTML inside a 3D scene).
   - Whether I need Safari/Firefox capture now (snapDOM) or prefer Chrome 157+ native HTML-in-canvas with graceful native-HTML fallback.
3. Choose the smallest matching entry point and explain the trade-off calmly in one line:
   - Default to `@petepetrash/munari/gpu` (~28 kB gzip over React, zero Three.js) for UI shaders, starter presets, finishes, 3D card tilt/lift/bend, cast shadows, and pointer lights.
   - Use `@petepetrash/munari` (root, ~570 kB gzip with Three.js + R3F — easily lazy-loaded per route with `React.lazy`, and already paid for if `three` is installed) when I want a 3D room/models, OrbitControls, or WebGL 2 fallback.
   - Stay on `/gpu` or the root entry; leave `@petepetrash/munari/advanced` for custom renderer integrations.
4. Install and configure using the project's package manager:
   - `/gpu` path: install `@petepetrash/munari` and dev dep `@petepetrash/munari-cli` (Node >= 22.18). Run `npx munari init`, `npx munari list`, and `npx munari info`, and read `node_modules/@petepetrash/munari-cli/SKILL.md` + `node_modules/@petepetrash/munari/gpu.d.ts` before coding. Vendor a starter preset (`npx munari add <name>`) or author a `*.material.ts` shader and compile it (`npx munari compile`).
   - Three.js path: install `@petepetrash/munari`, `@react-three/fiber`, `three@0.186.1` (exact pin), and `@types/three`; read `node_modules/@petepetrash/munari/index.d.ts` and `node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md`.
   - Cross-browser capture (if requested): install `@zumer/snapdom` and call `enableSnapdomCapture()` from `@petepetrash/munari/snapdom` once before mount.
   - Import `@petepetrash/munari/style.css` once.
5. Wire one real interactive component (or a clean demo route if I prefer a sandbox — always using real Munari `<SurfaceCanvas>` + `<Surface>`, never CSS approximations):
   - Give `SurfaceCanvas`'s parent and the captured content root explicit sizes, set `pointerMode="surfaces"` on overlays, and pair `:hover`/`:active` CSS with `[data-hover]`/`[data-active]`. Use `useCaptureSupport()` (SSR-safe) to check capture capability. Start gestures that require the scene after `onPresentationChange` reports `'scene'`.
   - Rely on Munari's built-in fallbacks instead of manual GPU capability probes: `<SurfaceCanvas>` stays on plain DOM on software GPUs by default (`softwareRendering="page"`), and animated or `<video>` cards can pass `live liveFallback="page"` on `<Surface>` (`refresh="live" liveFallback="page"` on the `/gpu` Surface) to stay native when an engine cannot follow live frames (snapDOM) while keeping effects in Chrome HTML-in-canvas.
   - For scrolling `/gpu` content, wrap native headings and material cards together in `<SurfaceCanvas>`. If a panel scrolls independently, put that wrapper inside the element with `overflow: auto`. Keep the default `exclusive={true}` when a scene replaces a page card.
   - Munari manages which Surfaces keep GPU resources. Load visible videos first. If distant videos delay the renderer, defer their sources and check when each clip first plays as it enters view.
   - Wrap Three.js routes in `React.lazy` unless they are the main landing view.
6. Verify with the project's typecheck/build (plus `npx munari check --deep` for compiled shaders), then summarize what you installed, which entry point you chose, how to preview it, and one easy visual tweak to try next.
```

## Requirements

- **Peer dependencies:** `react` and `react-dom` 19 or later.
- **Optional peers (for 3D scenes on the root / `/advanced` entries):** `three`
  ~0.186.1, `@react-three/fiber` ^9.8.1, and `@types/three` ~0.186.0 for
  TypeScript. When importing only `@petepetrash/munari/gpu`, none of these are
  required.
- **Optional peer (for non-Chromium / fallback capture):** `@zumer/snapdom`
  ^3.11.1 for `@petepetrash/munari/snapdom`.
- **Rendering:**
  - `@petepetrash/munari/gpu` renders directly to WebGPU via native pipelines
    and AOT-compiled `MaterialManifest`s (`@petepetrash/munari-cli`), with zero
    Three.js or runtime TypeGPU weight (`~86 kB` gzip loaded, `~28 kB`
    React-external).
  - `@petepetrash/munari` (root) renders with Three's `WebGPURenderer` and
    falls back to WebGL 2. Neither accepts GLSL (`ShaderMaterial` /
    `onBeforeCompile`); write custom 3D materials as TSL node materials. See
    [Materials on a SurfaceCanvas](https://github.com/petekp/munari/blob/v0.9.0/docs/scene-content.md#materials-on-a-surfacecanvas).
- **Capture:** HTML-in-canvas is available by default in Chrome 157 and later,
  without a feature flag or origin trial token. See
  [Chrome's stable release announcement](https://developer.chrome.com/blog/html-in-canvas).
  Browsers without this API need snapDOM (`@petepetrash/munari/snapdom`).
  In Safari, which has no `Element.moveBefore`, a handoff works but restarts a
  running CSS animation. The [capture engines](https://github.com/petekp/munari/blob/v0.9.0/docs/capture-engines.md) table compares
  the two.

Without a capture engine, or on a software GPU with `softwareRendering="page"`
(the default), content stays on the page. Use `softwareRendering="allow"` to
exercise software rendering in CI. With snapDOM, `liveFallback="page"` keeps
live content native. Pair it with `refresh="live"` on `/gpu` or `live` on the
Three.js entry.

## Install

### Zero-Three WebGPU (`/gpu`)

```sh
npm install @petepetrash/munari
npm install -D @petepetrash/munari-cli   # optional: CLI presets & AOT *.material.ts compiler
```

TypeScript projects with `skipLibCheck: false` on TypeScript 5.x should also install `@webgpu/types` when importing low-level WebGPU helpers (`GpuRenderer`, `GpuGeometry`, `DynamicTextureSlot`); default Vite `skipLibCheck: true` and TypeScript 6/7 need nothing extra.

### Three.js + R3F (3D scenes on the root entry)

```sh
npm install @petepetrash/munari @react-three/fiber
npm install three@0.186.1 --save-exact
npm install --save-dev @types/three
```

Pin `three`. The peer range is `~0.186.1`, but npm rewrites `three@~0.186.1` to
`^0.186.1` in `package.json`, which accepts 0.187. Three changes its WebGPU API
between minor versions. Keep `~0.186.1` there by hand if you prefer a range.

Import the stylesheet once, as the example below does. A TypeScript project that
imports `style.css` needs a CSS module declaration, such as the one in
`vite/client` types. The package leaves React, Three.js and R3F external as peers.

A minimal app bundles to about 2 MB minified (about 550 to 640 kB gzip), mostly
`three/webgpu`, and Vite warns about the chunk size. Load the route that mounts
`SurfaceCanvas` with `React.lazy` or a dynamic `import()` to keep it off the
first page.

## Your first Surface

Put your existing HTML component inside `Surface`. Its `inScene` boolean requests
where it should appear. The component stays mounted once, so its local state and
uncontrolled inputs survive the round trip.

```tsx
import { useId, useState } from 'react'
import { Surface, SurfaceCanvas, useCaptureSupport } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

function Counter() {
  const [count, setCount] = useState(0)
  return (
    <button type="button" style={{ width: 240, height: 100 }} onClick={() => setCount(count + 1)}>
      Count {count}
    </button>
  )
}

export function Example() {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const [inScene, setInScene] = useState(false)
  return (
    <main style={{ position: 'relative', minHeight: 400, padding: 32 }}>
      {supported && <SurfaceCanvas
        id={canvasId}
        pointerMode="surfaces"
        style={{ position: 'absolute', inset: 0 }}
      />}
      <Surface canvasId={canvasId} inScene={inScene}><Counter /></Surface>
      <button type="button" disabled={!supported} onClick={() => setInScene(value => !value)}>
        {inScene ? 'Show on page' : 'Show in scene'}
      </button>
    </main>
  )
}
```

`SurfaceCanvas` owns the R3F renderer, camera, and scene. It fills its parent, so
give the parent a size; an auto-height parent leaves a 150 px canvas. `Surface`
supplies a flat mesh matching the HTML's page position. Switching alone preserves its appearance.
A `finish` gives the mesh a lit physical material. Flight, deformation and
shader effects come from your scene code.

The canvas draws only when something asks for a frame, so an idle page costs
no GPU time. Captures, Surface motion, resizes and handoffs ask for their own.
An animation runs in `useCanvasFrame`, Munari's `useFrame`, and calls
`state.invalidate()` while it moves. Its `delta` is the canvas's frame step:
the time since the previous drawn frame, up to 0.1 s, and at most 1/30 s on
the first frame after the canvas was idle. R3F's own `useFrame` delta carries
the whole pause.

```tsx
import { useRef } from 'react'
import { MathUtils, type Mesh } from 'three'
import { useCanvasFrame } from '@petepetrash/munari'

function Dial({ target }: { target: number }) {
  const mesh = useRef<Mesh>(null)
  useCanvasFrame((state, delta) => {
    const dial = mesh.current
    if (!dial) return
    dial.rotation.y = MathUtils.damp(dial.rotation.y, target, 6, delta)
    if (Math.abs(target - dial.rotation.y) > 1e-4) state.invalidate()
  })
  return (
    <mesh ref={mesh}>
      <boxGeometry />
      <meshStandardMaterial />
    </mesh>
  )
}
```

Motion that plays while nobody uses the page, such as a drift, can rest. It
reads the time of a `createRestClock()` clock, which slows to a stop 5 s after
the last input, and `useRestClock(clock)` keeps the canvas drawing while it
moves; `/gpu` exports both too. A scene that must draw on every refresh passes
`frameloop="always"`.

### Give a Surface a finish

`finish` on `Surface` or `Surface.Root` is plain data, so it can be built on
the server. The canvas lights every finish with one key light, a rim light and
an environment. A finish with a `color` paints the body in the scene, and
Munari sets that color as `--munari-body` on the page copy. Give the content
`background: var(--munari-body)` so it shows the color on the page and stays
transparent in the capture. A finish's `pageLook` adds a CSS gradient and
shadow that stand in for the lighting until the scene is ready, as
`--munari-body-image` and `--munari-body-shadow`. You set the text color
in your own CSS.

```tsx
import { Surface, SurfaceCanvas, createSurfaceLight, type SurfaceFinish } from '@petepetrash/munari'

// Safe at module scope. `follow: 'pointer'` moves the key with the mouse.
const keyLight = createSurfaceLight({ follow: 'pointer' })

const lacquer: SurfaceFinish = {
  color: '#8c1022',
  roughness: 0.3,
  coat: { amount: 1, roughness: 0.02 },
}

function LacquerCard({ canvasId, inScene }: { canvasId: string; inScene: boolean }) {
  return (
    <>
      <SurfaceCanvas id={canvasId} lighting={{ key: keyLight }} style={{ position: 'absolute', inset: 0 }} />
      <Surface canvasId={canvasId} inScene={inScene} finish={lacquer}>
        <div style={{ background: 'var(--munari-body)', color: '#f5f2ee' }}>…</div>
      </Surface>
    </>
  )
}
```

`keyLight.set({ x, y })` moves the key in client CSS px without a React
render. Add `size: [width, height]` to make the key a softbox.
Under `lighting="none"` the canvas adds no lights, and finishes are lit by
your scene's own lights. The repository's `registry/finishes` folder holds 21 tuned
presets, such as lacquer, anodized aluminum, velvet, paper and glass, with a
suggested text color for each. Copy it into your project.

### Know when a scene has loaded

`<Loading>` calls `onLoaded` once, from an animation frame, when everything
inside it is complete: each `Surface` shown or settled on its page, each
`SurfaceCanvas` drawn with every object's pipelines built, and each of your waits
done. Keep your own cover over the scene until `onLoaded` runs.

```tsx
import { Loading, Surface, SurfaceCanvas, useLoadingWait } from '@petepetrash/munari'

function Model({ ready }: { ready: boolean }) {
  useLoadingWait('model', ready) // holds the boundary while false
  return null
}

<Loading
  onLoaded={() => setCovered(false)}
  late={{ afterMs: 3000, onLate: (report) => console.info(report.entries) }}
>
  <SurfaceCanvas id={canvasId} style={{ position: 'absolute', inset: 0 }} />
  <Surface canvasId={canvasId} inScene>…</Surface>
  <Model ready={modelReady} />
</Loading>
```

Time never finishes a load. Past `late.afterMs` of visible time the boundary
calls `onLate` once and keeps waiting. `<LoadingPending label="…" />` holds the
boundary from a Suspense fallback; add `holdLate` when the content it stands
in for brings its own `<Loading late>`. The
[loading guide](https://github.com/petekp/munari/blob/v0.9.0/docs/loading-boundaries.md)
covers nested deadlines, lazy Surfaces and `useLoadingStatus()`.
`<Loading>` is on the root entry only. On `/gpu`, wrap each section in
`<SurfaceReveal>` inside its canvas.

### If "Show in scene" stays disabled

The example keeps the card on the page when `useCaptureSupport()` is false.
The root entry's `useSurfaceStatus().reason` is then `'capture-unavailable'`, and
`formatSurfaceStatusReason` turns it into a sentence. Either option enables capture.

- Use Chrome 157 or later, where HTML-in-canvas is available by default.
- Call [`enableSnapdomCapture()`](https://github.com/petekp/munari/blob/v0.9.0/docs/capture-engines.md), which also covers other
  browsers.

`canvasId` selects the `SurfaceCanvas` with a matching `id`. Omit `canvasId` when
using the unnamed default canvas. Several Surfaces can share the same canvas
while their HTML stays in different parts of the page.

### Map a pointer into the scene

The scene's origin is the centre of its canvas. To place something under the
pointer, map the event's client point through the canvas's viewport.
`getCanvasViewport(canvasId)` reads the canvas's client rect when you call it,
so the result stays correct after the canvas moves. It also returns the pixel
ratio and the camera distance.

```tsx
import { getCanvasViewport, screenToPlane } from '@petepetrash/munari'
import { Vector3 } from 'three'

function onPointerMove(event: PointerEvent) {
  const viewport = getCanvasViewport(canvasId)
  if (!viewport) return // no canvas with that id, or it has no renderer yet
  const point = screenToPlane(event.clientX, event.clientY, viewport, 0, new Vector3())
  marker.position.copy(point)
}
```

The mapping holds for a camera on the z axis looking down it. That is a
perspective camera at `viewport.cameraZ`, or an orthographic camera one world
unit per CSS pixel. For an orthographic camera, `cameraZ` is `Infinity`.
`/gpu` exports the same `getCanvasViewport` and `screenToPlane`.

## Zero-Three WebGPU (`/gpu`) & `@petepetrash/munari-cli`

Use `@petepetrash/munari/gpu` when your effects live on a WebGPU overlay
without a Three.js scene graph. The [`/gpu` guide](https://github.com/petekp/munari/blob/v0.9.0/docs/gpu-runtime.md)
covers its Surface options, dynamic and video textures, and the CLI.

### Draw a shader over an element that stays on the page

`ElementSurface` draws a copy of an element you render, in its place, through
a `/gpu` material, and hides the element until the effect lands. The
[`/gpu` guide](https://github.com/petekp/munari/blob/v0.9.0/docs/gpu-runtime.md#elementsurface)
shows its use.

## Guides

- [Capture engines](https://github.com/petekp/munari/blob/v0.9.0/docs/capture-engines.md) compares HTML-in-canvas with snapDOM and covers enabling snapDOM, refresh and `live`.
- [Custom scene content](https://github.com/petekp/munari/blob/v0.9.0/docs/scene-content.md) covers `Surface.Root`, custom materials, `Surface.Prewarm` and renderer settings.
- [Custom compositor output](https://github.com/petekp/munari/blob/v0.9.0/docs/compositor-output.md) covers confirming presentation when a compositor draws Surfaces into render targets.
- [HTML that belongs in a scene](https://github.com/petekp/munari/blob/v0.9.0/docs/scene-surface.md) covers `SceneSurface`.
- [Element capture](https://github.com/petekp/munari/blob/v0.9.0/docs/element-capture.md) covers `useElementCapture`, `CaptureContent` and `useCaptureTransition`, which capture an element that stays native, detached React children, and the state an update replaces.
- [Sharpness](https://github.com/petekp/munari/blob/v0.9.0/docs/sharpness.md) covers pixel ratio, capture density and `quality`, which draws fewer pixels for a faster frame.
- [Know when a scene has loaded](https://github.com/petekp/munari/blob/v0.9.0/docs/loading-boundaries.md) covers `<Loading>`, late notices, `holdLate` and `useLoadingStatus()`.
- [Observe and animate a Surface](https://github.com/petekp/munari/blob/v0.9.0/docs/observing-a-surface.md) covers section reveals, status, progress and drivers.
- [Page layouts and canvases](https://github.com/petekp/munari/blob/v0.9.0/docs/page-layouts-and-canvases.md) covers scrolling panels, `usePageTarget()`, multiple canvases, and pointer routing around meshes.
- [When enhanced rendering is unavailable](https://github.com/petekp/munari/blob/v0.9.0/docs/native-fallback.md) covers the native fallback.
- [Next.js and server rendering](https://github.com/petekp/munari/blob/v0.9.0/docs/nextjs.md) covers client entries and `useCaptureSupport()` on the server.
- [Testing and troubleshooting](https://github.com/petekp/munari/blob/v0.9.0/docs/testing-and-troubleshooting.md) covers the inert copy in the DOM and known console output.
- [Authoring rules](https://github.com/petekp/munari/blob/v0.9.0/docs/authoring.md) describe the browser capture constraints.
- [Demo source map](https://github.com/petekp/munari/blob/v0.9.0/ALL-DEMO-API.md) links the implementations across Flight, Controls, Knobs, Selection, Gallery and the other scenes.
- [Agent workflow](https://github.com/petekp/munari/blob/v0.9.0/docs/agent-workflow.md) maps a change to its owner and check.
- `/advanced` exports frame sources, manual presentation receipts,
  `readSurfaceFrameState`, and capture inspection. These are for custom renderers.
  `createVisualCopy(element)`, also on `/gpu`, makes the inert copy of live
  content that a transition effect draws. Refresh one with
  `copy.installIn(parent)`.
  `takeRendererFrames(renderer)` stops three's endless frame loop on a
  `WebGPURenderer` your app creates ([how](https://github.com/petekp/munari/blob/v0.9.0/docs/scene-content.md#a-renderer-your-app-creates)).
- The tracked [Munari skill](https://github.com/petekp/munari/blob/v0.9.0/.agents/skills/munari/SKILL.md) teaches this API to agents.
- [Development](https://github.com/petekp/munari/blob/v0.9.0/docs/development.md) has the repo layout, the check commands and how to run the lab locally.
