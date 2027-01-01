---
name: munari
description: Build and review React interactions that move HTML between the page and a WebGPU or Three.js scene with Munari.
---

# Munari

Munari draws a React component's HTML in a scene while the component keeps its DOM
and state. This file has the rules an agent needs beyond the package's `README.md`,
which covers installing, a first Surface, finishes and animation.

## Choose the entry

Choose the simplest path that meets the user's goal. For a flat transform or an ordinary page transition, start with CSS. For a shader on captured HTML, a shared light or an interactive bend, use Munari. Keep gesture policy, springs and timelines in the app. Verify the original control still works with the effect on and off.

## WebGPU

Start with `@petepetrash/munari/gpu` in a React 19 or later app. Import `@petepetrash/munari/style.css` once. Use a page-backed `Surface` inside `SurfaceCanvas`. Put the canvas inside any independently scrolling panel. The package README includes a complete example.

- Use `finish` for a lit body or `effects={[edgeLight(), pageShadow()]}` for draws around it. A later call to the same factory replaces the earlier call.
- For recipes or compiled shaders, install the matching `@petepetrash/munari-cli` as a dev dependency and read its `SKILL.md`.
- Read app values in `onFrame` and wake the canvas with `requestGpuFrame(canvasId)` when one changes. Use `ctx.deform` for a bend that changes hit testing. A vertex shader alone moves only the pixels.
- `onStatusChange` reports presentation. Check `reason` and `waitingFor` when the scene is missing. Test the page fallback independently.
- `refresh="auto"` follows DOM mutations. Use `refreshKey` for changes such as drawing into a nested canvas. See the [WebGPU guide](https://github.com/petekp/munari/blob/v0.11.0/docs/gpu-runtime.md).

## Three.js

Use `@petepetrash/munari` with Three.js and React Three Fiber if HTML belongs in a 3D scene or needs the WebGL 2 fallback. The following sections describe this entry.

Import only from `@petepetrash/munari`, `/gpu`, `/advanced`, `/snapdom` and
`/style.css`. If a name is not exported, do not reach into the package's files.

## Starter

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

enableSnapdomCapture() // for browsers without HTML-in-canvas; needs @zumer/snapdom

function Card() {
  const [count, setCount] = useState(0)
  return (
    <div style={{ width: 320, height: 200, background: '#fff', color: '#111' }}>
      <button onClick={() => setCount(count + 1)}>Count {count}</button>
      <input type="text" aria-label="Note" autoComplete="off" />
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

## Choose the component

- `Surface` moves one component between the page and the scene.
- `Surface.Root`, `.HTML`, `.Scene` and `.Mesh` do the same with your own meshes.
  Several `Surface.HTML` parts each take a `part` name, which a mesh selects.
- `SceneSurface` draws HTML that exists only in the scene. It has no page copy, so
  give it a fallback of your own.
- `useElementCapture()` captures an element that stays on the page.
  `CaptureContent` captures separate React children at a size you give.
- `useCaptureTransition()` runs a state change behind a capture of the old state.

## Captured content

- Give the content root a size, and animate elements inside it. Do not put
  `opacity` or `transform` on the root, or `mask-image` anywhere in it.
- Pair every `:hover` and `:active` rule with `[data-hover]` and `[data-active]`.
  Exclude `[data-pointer-focus]` from `:focus-visible` rules.
- Put no styles on `.ui-root`. They would change the drawn copy and not the page.
  Style the content root, or an ancestor of the Surface.
- The capture follows input, layout, fonts, images and the end of transitions. Pass
  `live` for ongoing changes on HTML-in-canvas. After a one-off app update, call
  the function returned by `useSurfaceRefresh()` on either capture engine. Do this after drawing into a nested `<canvas>` too.
- snapDOM ignores `live` on a Surface and holds the content still in the scene.
  `liveFallback="page"` keeps that content on the page instead.
- While a Surface is in the scene, the page can hold an `inert` copy that keeps its
  place. Tests must select the element outside `[inert]`.

## The canvas

- `pointerMode` defaults to `"scene"`, which takes the pointer over the whole canvas.
  Set `"surfaces"` on an overlay.
- The canvas draws on demand. Read your app’s pose in `useCanvasFrame`. Call
  `state.invalidate()` while something moves and when its target changes. Do not use
  R3F's global `invalidate()`, which throws while a canvas has no renderer.
- Motion that plays while nobody uses the page can rest. Read `time()` from a
  `createRestClock()` clock, and call `useRestClock(clock)` in a component inside
  the canvas. By default the clock starts to slow 5 s after the last input and stops
  1 s later.
- Several canvases need distinct `id`s, and each Surface names one with `canvasId`.

## Placing a mesh

- `Surface.Mesh` inside a `Surface` follows the page: `placement="match-dom"`. It
  sits one unit in front of the camera, so a transformed parent `<group>` moves it
  relative to the camera. It can leave the view while the status still says
  `'scene'`.
- To place it yourself, pass `placement="manual"` and a geometry. The default
  geometry is a 1 by 1 plane. In `SceneSurface`, or on a mesh written in the canvas
  with `surface={handle}`, `manual` is the default.
- For one world unit per CSS pixel at z = 0, put the camera at
  `z = cameraDistance(canvasHeight, fov)`, exported from the root entry.

## Materials

- Write custom materials as TSL node materials. The renderer accepts no GLSL, so
  `ShaderMaterial` and `onBeforeCompile` do not work.
- A custom material that shows the capture is a component that calls
  `useSurfaceNodes()` and returns `<primitive object={m} attach="material" />`. The
  `material` prop does not apply the capture for you.
- For light along a Surface's rounded outline, pass `effects={[edgeLight()]}` instead of
  writing a shader. For another draw around the card, make one with `defineSurfaceEffect`. It
  draws nothing on a mesh with its own geometry or a material that moves its corners.
  `edgeLight()` reads the CSS `border-radius` from the capture, so call the function
  `useSurfaceRefresh()` returns after code changes the radius in the scene.
- A captured pixel is premultiplied sRGB. Pass it through `applyCornerMask`, then
  either return it with `encodedOutput`, or decode it with `decodeSurfaceColor`,
  work in linear light, and return it with `premultipliedOutput`.
- Set `premultipliedAlpha: true` on a translucent material.
- You borrow a captured texture. Do not dispose it.

## Status and motion

- `useSurfaceStatus()` returns `requestedInScene`, `presentation` (`'page'`,
  `'scene'` or null), `sceneReady`, `isTransitioning`, `copyBehind`, `engine`,
  `supported`, `reason` and `waitingFor`. `reason` is a refusal you have to fix,
  and `waitingFor` is a wait that ends on its own.
- Read `presentation`, not your own `inScene` state, to choose between the page and
  scene versions of an action.
- `useSurfaceProgress().get()` is linear, 0 to 1. `.eased()` applies a curve.
- `useSurfaceDriver(step)` lets you drive the motion. `step` returns the next
  progress value.

## Input

- With HTML-in-canvas, a flat, uncovered Surface that faces the camera gets real
  browser events, with a real caret and selection. The mesh's `onPointer*` props do
  not fire then.
- Otherwise, and always under snapDOM, Munari sends synthetic events, and the mesh's
  `onPointer*` props fire. `pointerRoute="relay"` selects this always.
- Keep actions on the HTML controls. `Surface.Mesh` has no `onClick`. Use `onPointerUp` for mesh-specific release work.

## When it does not work

- `supported: false` with `'capture-unavailable'` means the browser cannot capture
  HTML. Chrome 157 and later can. Other browsers need `enableSnapdomCapture()`,
  called before the first Surface mounts.
- `'software-rendering'` means the machine has only a software GPU. Pass
  `softwareRendering="allow"` to `SurfaceCanvas` in CI only.
- A canvas 150 px tall has a parent with no height.
- A skipped browser test did not test the effect.
