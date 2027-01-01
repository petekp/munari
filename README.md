# @petepetrash/munari

**HTML, 3D, and Shaders, Unified.**

Munari is a React library for lighting, shading and bending interactive HTML.
Curl a form while someone types in it, or magnify a row and let them click
the button where it appears. You keep the component, its state and its event
handlers. Munari draws it in WebGPU or Three.js and maps input back to the HTML.

Start with one component. It can stay in the scene for a material or return to
the page after a gesture. Your app decides how it moves. Keep your animation
library, or drive it directly from input.

[Try the demos](https://munari.vercel.app/) · [First example](#your-first-surface) · [Agent setup](#start-with-an-ai-agent) · [When to use Munari](https://github.com/petekp/munari/blob/main/docs/why-munari.md)

## Requirements

Use React and React DOM 19 or later. Choose the renderer separately from the
way the browser captures HTML.

| What you need | Import from | Renderer |
| --- | --- | --- |
| A lit, refracted or bent component on a page | `@petepetrash/munari/gpu` | WebGPU directly |
| HTML alongside models and cameras in a Three.js scene | `@petepetrash/munari` | Three.js and React Three Fiber on WebGPU or WebGL 2 |

Chrome 157 and later include [HTML-in-canvas](https://developer.chrome.com/blog/html-in-canvas).
For other browsers you can enable [snapDOM](https://github.com/petekp/munari/blob/v0.11.0/docs/capture-engines.md).
It captures a copy and has different limits for video, animation and text selection.
It cannot add WebGPU to a browser. The usual page-backed `Surface` keeps its HTML
on the page when the browser cannot capture or draw it. Scene-only content needs
an explicit fallback.

Use CSS for a simple tilt or shadow. Use Munari when the result needs the
component's captured pixels, shared lighting or a shape that changes where
a control can be clicked.

## Install

Install the library in an existing React app to run the WebGPU example.

```sh
npm install @petepetrash/munari
```

Import `@petepetrash/munari/style.css` once. TypeScript needs a declaration for
CSS imports, which Vite projects get from `vite/client`. On TypeScript 5 with
`skipLibCheck: false`, also install `@webgpu/types`.

For a Three.js scene, also install the renderer peers. Load that route with
`React.lazy` or a dynamic import to keep Three.js off pages that use only `/gpu`.

```sh
npm install @react-three/fiber@^9.8.1 three@~0.186.1
npm install --save-dev @types/three@~0.186.0
```

For snapDOM, install `@zumer/snapdom`. Enable it once before mounting a Surface.

```ts
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()
```

## Your first Surface

Use the WebGPU entry to light a fixed-width reading list item. The button updates
ordinary React state. The checkbox asks Munari to switch between the scene
and the page.

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

function ReadingList() {
  const [saved, setSaved] = useState(false)
  return (
    <section style={{
      width: '100%', boxSizing: 'border-box', padding: 20, borderRadius: 16,
      color: 'white', background: 'var(--munari-body, #193457)',
    }}>
      <p>Design as Art</p>
      <button type="button" aria-pressed={saved} onClick={() => setSaved(!saved)}>
        {saved ? 'Saved' : 'Save'}
      </button>
    </section>
  )
}

export function Example() {
  const [lit, setLit] = useState(true)
  const [key] = useState(() => createSurfaceLight({ follow: 'pointer' }))
  return (
    <SurfaceCanvas lighting={{ key }} style={{ width: 280, margin: '24px auto' }}>
      <Surface
        inScene={lit}
        finish={{ color: '#193457', roughness: 0.32 }}
        effects={[edgeLight()]}
      >
        <ReadingList />
      </Surface>
      <label>
        <input type="checkbox" checked={lit} onChange={e => setLit(e.target.checked)} />
        Lighting
      </label>
    </SurfaceCanvas>
  )
}
```

Move the pointer over the card. Press **Save**, turn off **Lighting**, and
press the same button again using the keyboard. The saved state should
survive the switch. Try changing `roughness` to soften the reflection.

`inScene` is a request. Read `onStatusChange` to check whether `presentation`
is `'scene'` or `'page'`. A working button alone cannot tell you which path ran.
See [fallback and status codes](https://github.com/petekp/munari/blob/v0.11.0/docs/native-fallback.md).

### In a Three.js scene

Use the root entry when your UI shares a scene with Three.js objects. This
example shows how a canvas can cover the page while leaving the area outside
the counter interactive.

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

The counter looks the same in the scene because `Surface` draws a flat
mesh at its place on the page. Add a finish or a material to change its appearance.

The Three.js canvas fills its parent, so give the parent a size. `canvasId`
picks the canvas with that `id`. Omit both for a single default canvas. With
`pointerMode="surfaces"` the canvas takes the pointer only over a Surface. That is
the default on `/gpu`. Here the default is `"scene"`, which takes the pointer over
the whole canvas and blocks the page beneath.

If "Show in scene" stays disabled, the browser cannot capture HTML. Use Chrome 157
or later, or add [snapDOM](https://github.com/petekp/munari/blob/v0.11.0/docs/capture-engines.md).
On a machine with only a software GPU the button works, but the card stays on the
page. Inside a Surface, `useSurfaceStatus()` reports why it is not in the scene.
To read it from outside, see [Observe and animate a Surface](https://github.com/petekp/munari/blob/v0.11.0/docs/observing-a-surface.md).

### Show a control in two places on `/gpu`

Place one `Surface.HTML` and one or more `Surface.View` elements inside
`Surface.Root`. Each view shows a region of the same capture. Both the
original and the view take input through the same HTML control.

Name a region with `data-munari-anchor="mute"` and show it elsewhere with
`<Surface.View from="mute" />`. CSS places the view. See the
[settings example](https://github.com/petekp/munari/blob/v0.11.0/docs/observing-a-surface.md#show-a-live-control-in-two-places).

### Use a shader preset on `/gpu`

Install the matching CLI version for registry recipes and compiled materials.
The CLI requires Node 22.18 or later. The foil preset includes a compiled shader.
To write your own, see the [material guide](https://github.com/petekp/munari/blob/v0.11.0/packages/cli/SKILL.md).

```sh
npm install --save-dev @petepetrash/munari-cli
npx munari init
npx munari add foil
```

Import the generated manifest from the directory configured in `munari.json`.
With the defaults, put the example in `src/App.tsx` beside the `materials` directory.

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { foilManifest } from './materials/foil.material.gen'
import '@petepetrash/munari/style.css'

export function App() {
  const [inScene, setInScene] = useState(false)
  return (
    <SurfaceCanvas>
      <button type="button" onClick={() => setInScene(value => !value)}>Toggle foil</button>
      <Surface inScene={inScene} material={foilManifest}>
        <article style={{ width: 320, height: 200, background: '#fff', color: '#111' }}>Your card</article>
      </Surface>
    </SurfaceCanvas>
  )
}
```

## Give a Surface a finish

The [reading list](#your-first-surface) uses a blue finish. Change its
`color`, `metalness` and `roughness` to try another material. In your CSS,
use `var(--munari-body)` for the background. The page paints the color until
the scene takes over.

A canvas can light several Surfaces. Use the [finishes and lighting guide](https://github.com/petekp/munari/blob/main/docs/lighting.md)
to add a coat, brush a metal surface, aim the lights or reflect a bright panel.
The [finishes recipe](https://github.com/petekp/munari/blob/v0.11.0/registry/finishes/README.md)
has tuned presets to copy.

## Light a Surface's edge

On either entry, `effects={[edgeLight()]}` follows the rounded outline.
Use `edgeLight({ outerGlow: 0 })` to turn off the glow. On `/gpu`, combine
the edge and a page shadow with `effects={[pageShadow(), edgeLight()]}`.
See [edge lighting](https://github.com/petekp/munari/blob/main/docs/lighting.md#light-a-surfaces-edge)
for controls and layering limits.

## Draw an effect of your own

`defineSurfaceEffect` makes an effect to list beside these, as in
`effects={[edgeLight(), ring({ width: 3 })]}`.
[This guide](https://github.com/petekp/munari/blob/v0.11.0/docs/surface-effects.md) shows how.
Use the factory from the same entry as `Surface`. It draws behind or in front
of the card. A later call to the same factory replaces an earlier one.
Use a finish or material to shade the card itself.

## Drive the scene with your animation library

Keep the animation code you already have. The app supplies the values and
Munari schedules rendering. A frame request wakes a resting canvas. Munari
also requests frames for capture, resizing and handoffs.

On the Three.js entry, apply the values in `useCanvasFrame`. Here the app uses
Three.js damping to turn a mesh. It requests frames only while the dial moves.

```tsx
import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { MathUtils, type Mesh } from 'three'
import { useCanvasFrame } from '@petepetrash/munari'

function Dial({ target }: { target: number }) {
  const mesh = useRef<Mesh>(null)
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => invalidate(), [invalidate, target])
  useCanvasFrame((state, delta) => {
    const dial = mesh.current
    if (!dial) return
    dial.rotation.y = MathUtils.damp(dial.rotation.y, target, 6, delta)
    if (Math.abs(target - dial.rotation.y) > 1e-4) state.invalidate()
  })
  return (
    <mesh ref={mesh}>
      <boxGeometry />
      <meshNormalMaterial />
    </mesh>
  )
}
```

R3F's `useFrame` delta includes time spent idle. `useCanvasFrame` supplies the
canvas step instead. Use `frameloop="always"` only for continuous motion.

On `/gpu`, read the current value in `onFrame`. When an external value changes,
call `requestGpuFrame(canvasId)`. Return `true` from `onFrame` only if the
Surface needs another frame. The [Effects example](https://github.com/petekp/munari/blob/v0.11.0/apps/lab/src/scenes/effects/Effects.tsx)
keeps its spring in the app. A completed animation does not tell you whether
the scene is visible. Check `presentation` before relying on the handoff.

When multiple Surfaces need the same pose, pass the same reader function
to `ctx.sample(read)` inside their `onFrame` callbacks. Munari reads it once per
canvas draw, so a track and its thumb can use the same value.

## Follow a drag

The browser may never send the release of a press. The context menu, another tab or
another window can take it, and the dragged thing then stays on the pointer.
`followPress` ends the press in each of those cases. Both entries export it:

```tsx
import { useEffect, useRef, type PointerEvent } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari'

function DragHandle({ onDrag }: { onDrag: (x: number, y: number) => void }) {
  const press = useRef<FollowedPress | null>(null)
  useEffect(() => () => press.current?.cancel(), [])
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || press.current) return
    press.current = followPress(event.nativeEvent, {
      move: ({ clientX, clientY }) => onDrag(clientX, clientY),
      end: () => { press.current = null },
    })
    press.current.capture(event.currentTarget)
  }
  return <div onPointerDown={onPointerDown} style={{ touchAction: 'none' }} />
}
```

`end` runs once. It gets the event that let go, or `null` when the press was lost or
cancelled.

Inside a Surface drawn in the scene, the `pointerdown` has the content's coordinates,
and `move` and `end` get the page's. Measure a drag there from its first move.
`capture` does nothing there.

## Start with an AI agent

Copy this prompt into a coding agent with access to your project.

```text
Help me add Munari (`@petepetrash/munari`) to one React component in this project.

1. Inspect the package manager, bundler, rendering environment, React version and existing animation code. React and React DOM must be 19 or later. Tell me before changing versions.
2. Use the task I described. If the target or browser requirements are unclear, ask which control to enhance and where the effect must run. If ordinary CSS meets the goal, explain why before adding a renderer.
3. Choose the smallest entry that fits.
   - Default to `@petepetrash/munari/gpu` for lighting, finishes, shaders and bends on HTML. It uses WebGPU directly.
   - Use `@petepetrash/munari` to put HTML in a Three.js scene or to support WebGL 2. Load Three.js only where needed.
   - Use the published types and leave `@petepetrash/munari/advanced` for custom renderer integrations.
4. Install `@petepetrash/munari` and import `@petepetrash/munari/style.css` once. Read `node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md`.
   - Built-in WebGPU finishes and effects need no CLI. For presets or compiled shaders, install the matching `@petepetrash/munari-cli` as a dev dependency with Node 22.18 or later. Read its `SKILL.md`. Run `npx munari list` for recipes or `npx munari compile` for a custom material.
   - For Three.js add `@react-three/fiber@^9.8.1` and `three@~0.186.1`. For TypeScript add `@types/three@~0.186.0` as a dev dependency.
   - To capture HTML where HTML-in-canvas is unavailable, install `@zumer/snapdom` and call `enableSnapdomCapture()` from `@petepetrash/munari/snapdom` before mounting any Surface. Check the renderer requirements separately.
5. Keep the component's HTML, state, event handlers and animation library. The app supplies changing values. Munari draws the result and coordinates the handoff.
   - Give the captured root a layout box. On `/gpu`, put `Surface` inside `SurfaceCanvas`. Place the canvas inside any independently scrolling panel. For a Three.js overlay, size its parent and use `pointerMode="surfaces"`.
   - Pair `:hover` and `:active` with `[data-hover]` and `[data-active]`. Keep the focused control visible. Match hit testing to any bend.
   - Use presentation status to tell when the scene has taken over. Keep the original action usable on the page when capture or rendering is unavailable.
6. Run the relevant type and build checks, plus `npx munari check --deep` for compiled shaders. Try the control in the scene and on the page. Report the entry, dependencies, preview, evidence and anything you could not verify.
```

## Guides

- [What belongs in Munari](https://github.com/petekp/munari/blob/main/docs/product.md) explains the project’s design principles. For API details, use the guides for your installed version.
- [Surface effects](https://github.com/petekp/munari/blob/v0.11.0/docs/surface-effects.md) shows how to add draws around the card on either renderer.
- [`/gpu` runtime](https://github.com/petekp/munari/blob/v0.11.0/docs/gpu-runtime.md) covers its Surface options, `ElementSurface`, and dynamic and video textures.
- [Capture engines](https://github.com/petekp/munari/blob/v0.11.0/docs/capture-engines.md) compares HTML-in-canvas with snapDOM and covers refresh and `live`.
- [Authoring rules](https://github.com/petekp/munari/blob/v0.11.0/docs/authoring.md) list the CSS that captured content can and cannot use.
- [Custom scene content](https://github.com/petekp/munari/blob/v0.11.0/docs/scene-content.md) covers `SceneSurface`, custom materials, `Surface.Prewarm`, compositors and renderer settings.
- [Element capture](https://github.com/petekp/munari/blob/v0.11.0/docs/element-capture.md) covers drawing a copy of an element that stays on the page, and transitions between two states.
- [Observe and animate a Surface](https://github.com/petekp/munari/blob/v0.11.0/docs/observing-a-surface.md) covers status, progress, drivers and section reveals.
- [Page layouts and canvases](https://github.com/petekp/munari/blob/v0.11.0/docs/page-layouts-and-canvases.md) covers scrolling panels, several canvases, and content that moves between layouts.
- [Know when a scene has loaded](https://github.com/petekp/munari/blob/v0.11.0/docs/loading-boundaries.md) covers `<Loading>`.
- [Sharpness](https://github.com/petekp/munari/blob/v0.11.0/docs/sharpness.md) covers pixel ratio, capture density and `quality`.
- [When effects are unavailable](https://github.com/petekp/munari/blob/v0.11.0/docs/native-fallback.md) covers the page fallback and every status code.
- [Next.js, testing and troubleshooting](https://github.com/petekp/munari/blob/v0.11.0/docs/testing-and-troubleshooting.md)
- [Demo source map](https://github.com/petekp/munari/blob/v0.11.0/ALL-DEMO-API.md) links each demo to its code.
- [Development](https://github.com/petekp/munari/blob/v0.11.0/docs/development.md) covers working on this repository: setup, checks and releases.
