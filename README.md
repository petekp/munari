# @petepetrash/munari

**HTML, 3D, and Shaders, Unified.**

Munari draws your React components in WebGPU or Three.js while they keep their
original DOM and state. It captures the HTML as a texture, updates that texture
as people type and click, sends input back to the real elements, and hands the
content between the page and the scene. You build each component once in HTML and
CSS, and wherever effects can't run, the page shows that same HTML. The project
is named for the Italian designer and artist Bruno Munari.

## Start with an AI agent

Copy this prompt into Claude Code, Cursor, Codex, or any coding agent (add what you want to build if you already have an idea):

```text
Help me set up Munari (`@petepetrash/munari`) in this project and build my first working interaction.

1. Inspect the repo first: `package.json`, the package manager, the React version (19 or later is required), the bundler and SSR setup, and whether `three` is already installed. If React is older or absent, tell me before installing anything.
2. If I already described what I want, go straight to setup. Otherwise ask me 2 or 3 short questions:
   - Which UI element or effect I want, such as a card that tilts and lifts, a glass or foil finish, a custom shader, or HTML inside a 3D scene.
   - Whether the effect must run in Safari and Firefox now, which needs snapDOM, or only in Chrome 157 and later. Other browsers then show the same HTML on the page.
3. Choose the smallest entry point that fits, and explain the trade-off in one line:
   - Default to `@petepetrash/munari/gpu` (about 88 kB gzip with React, plus 48 kB once WebGPU starts, no Three.js) for UI shaders, presets, finishes, card tilt, lift and bend, cast shadows, and pointer lights.
   - Use `@petepetrash/munari` (about 576 kB gzip with React, mostly Three.js) for 3D models, a 3D room, OrbitControls, or a WebGL 2 fallback. Load it with `React.lazy` unless it is the main landing view.
   - Stay on those two; leave `@petepetrash/munari/advanced` for custom renderer integrations.
4. Install with the project's package manager, and import `@petepetrash/munari/style.css` once:
   - `/gpu`: install `@petepetrash/munari`, and `@petepetrash/munari-cli` as a dev dependency (Node 22.18 or later). Read `node_modules/@petepetrash/munari-cli/SKILL.md` before coding. Run `npx munari init` and `npx munari list`, then copy in a preset with `npx munari add <name>`, or write a `*.material.ts` shader and run `npx munari compile`.
   - Three.js: install `@petepetrash/munari`, `@react-three/fiber` and `three@~0.186.1`, and `@types/three@~0.186.0` as a dev dependency. Read `node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md` before coding.
   - snapDOM, if I asked for Safari or Firefox: install `@zumer/snapdom` and call `enableSnapdomCapture()` from `@petepetrash/munari/snapdom` once, before the first Surface mounts.
5. Wire up one real component, or a demo route if I prefer. Use `<SurfaceCanvas>` and `<Surface>`, never a CSS imitation:
   - Give the parent of `SurfaceCanvas` and the root of the captured content explicit sizes. Set `pointerMode="surfaces"` on a canvas that overlays the page. Pair each `:hover` and `:active` rule with `[data-hover]` and `[data-active]`.
   - Rely on the built-in fallbacks instead of probing the GPU. The content stays on the page when the browser cannot capture it or has only a software GPU. For animated or `<video>` content, pass `live liveFallback="page"` (`refresh="live" liveFallback="page"` on `/gpu`), which keeps it on the page under snapDOM.
   - Start a gesture that needs the scene only after `onPresentationChange` reports `'scene'`.
   - For scrolling `/gpu` content, wrap the headings and the cards together in `<SurfaceCanvas>`. If a panel scrolls on its own, put that wrapper inside the element with `overflow: auto`.
6. Run the project's typecheck and build, and `npx munari check --deep` if you compiled shaders. Then tell me what you installed, which entry point you chose, how to preview it, and one easy visual change to try next.
```

## Requirements

- `react` and `react-dom` 19 or later.
- Chrome 157 or later, which has the
  [HTML-in-canvas API](https://developer.chrome.com/blog/html-in-canvas) on by
  default. Other browsers show the page HTML, unless you add
  [snapDOM](https://github.com/petekp/munari/blob/v0.11.0/docs/capture-engines.md)
  (`@zumer/snapdom` ^3.11.1).

Pick one entry point:

| | `@petepetrash/munari/gpu` | `@petepetrash/munari` |
|---|---|---|
| Use it for | Shaders, finishes, shadows and motion on page elements | 3D scenes with models, lights and cameras |
| Draws with | WebGPU | Three.js and React Three Fiber (R3F), on WebGPU or WebGL 2 |
| Also needs | Nothing. `@petepetrash/munari-cli` adds presets and compiles shaders | `three` ~0.186.1, `@react-three/fiber` ^9.8.1 |
| Size with React, gzip | About 88 kB, and 48 kB more once WebGPU starts | About 576 kB, mostly Three.js |

With the Three.js entry, load the route that mounts `SurfaceCanvas` with
`React.lazy` or a dynamic `import()` to keep that weight off the first page.

## Install

For `/gpu`:

```sh
npm install @petepetrash/munari
npm install --save-dev @petepetrash/munari-cli
```

For Three.js:

```sh
npm install @petepetrash/munari @react-three/fiber three@~0.186.1
npm install --save-dev @types/three@~0.186.0
```

Import `@petepetrash/munari/style.css` once. TypeScript needs a declaration for
CSS imports, which Vite projects get from `vite/client`. On TypeScript 5 with
`skipLibCheck: false`, also install `@webgpu/types`.

## Your first Surface

Put your component inside `Surface`. Its `inScene` prop says where the content
should appear. The component stays mounted, so its state and input values survive
the round trip.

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

The counter looks the same in the scene, because `Surface` draws it on a flat
mesh at its place on the page. Effects come from a finish, a material, or your own
scene code.

`SurfaceCanvas` fills its parent, so give the parent a size. `canvasId` picks the
canvas with that `id`; leave both out when the page has one canvas. With
`pointerMode="surfaces"` the canvas takes the pointer only over a Surface. That is
the default on `/gpu`. Here the default is `"scene"`, which takes the pointer over
the whole canvas and blocks the page beneath.

If "Show in scene" stays disabled, the browser cannot capture HTML. Use Chrome 157
or later, or add [snapDOM](https://github.com/petekp/munari/blob/v0.11.0/docs/capture-engines.md).
On a machine with only a software GPU the button works, but the card stays on the
page. Inside a Surface, `useSurfaceStatus()` reports why it is not in the scene.
To read it from outside, see [Observe and animate a Surface](https://github.com/petekp/munari/blob/v0.11.0/docs/observing-a-surface.md).

### The same idea on `/gpu`

On `/gpu`, wrap the page content in the canvas. This example uses the `foil`
preset, which `npx munari init` and `npx munari add foil` copy into
`src/materials`:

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

### Show a control in two places on `/gpu`

Place one `Surface.HTML` and one or more `Surface.View` elements inside
`Surface.Root`. Each view shows a region of the same capture. Both the
original and the view take input through the same HTML control.

Name a region with `data-munari-anchor="mute"` and show it elsewhere with
`<Surface.View from="mute" />`. CSS places the view. See the
[settings example](https://github.com/petekp/munari/blob/main/docs/observing-a-surface.md#show-a-live-control-in-two-places).

## Give a Surface a finish

`finish` gives a Surface a lit physical material on either entry. It is plain
data, and the canvas supplies the lighting.

```tsx
import { Surface, SurfaceCanvas, createSurfaceLight, type SurfaceFinish } from '@petepetrash/munari'

const keyLight = createSurfaceLight({ follow: 'pointer' })

const lacquer: SurfaceFinish = {
  color: '#8c1022',
  roughness: 0.3,
  coat: { amount: 1, roughness: 0.02 },
}

function LacquerCard({ canvasId, inScene }: { canvasId: string; inScene: boolean }) {
  return (
    <>
      <SurfaceCanvas
        id={canvasId}
        lighting={{ key: keyLight }}
        pointerMode="surfaces"
        style={{ position: 'absolute', inset: 0 }}
      />
      <Surface canvasId={canvasId} inScene={inScene} finish={lacquer}>
        <div style={{ background: 'var(--munari-body)', color: '#f5f2ee' }}>…</div>
      </Surface>
    </>
  )
}
```

Munari sets `--munari-body` to the finish's color on the page and to
`transparent` in the scene, where the material draws the color. Set the text color
in your own CSS. The [finishes recipe](https://github.com/petekp/munari/blob/v0.11.0/registry/finishes/README.md)
has tuned presets to copy, such as lacquer, velvet, paper and glass.

`detail` adds relief, such as brushed grooves or paper fibers. `angle` turns it, in
degrees clockwise as CSS `rotate()` does, and the highlight of `anisotropy` turns with
it. Brushed grooves run across the card until you turn them:

```tsx
const brushedUpright: SurfaceFinish = {
  color: '#2f5f8a',
  metalness: 1,
  roughness: 0.35,
  detail: { kind: 'brushed', scale: 1.2, depth: 0.06, angle: 90 },
  anisotropy: { amount: 0.65, rotation: Math.PI / 2 },
}
```

`anisotropy.rotation` is in radians, counter-clockwise, and sets which way the highlight
stretches before `angle` turns it.

## Aim and color the lights

A canvas lights its finishes with two lights. The key stands in front of the cards. The
rim comes from one side and brightens the edges and corners that face it. It comes from
the upper left unless you move it, so a card with a rounded edge is brightest at its
upper left corner.

```tsx
<SurfaceCanvas
  lighting={{
    key: { color: '#ffd9a0' },
    rim: { direction: 90, elevation: 20, color: '#a0c8ff' },
  }}
/>
```

`direction` is where the rim comes from, in degrees clockwise from the top of the page:
0 is the top, 90 the right, and 315, the default, the upper left. `elevation` is its height
in degrees above the page, 15 by default. Colors are sRGB hex strings, and `rim: false`
turns the rim off. To change the key's color without a React render, call
`keyLight.set({ color: '#ffd9a0' })` on a light from `createSurfaceLight()`.

## Reflect a bright panel

`panel` gives glossy finishes a bright rectangle to reflect, like a window beside a lacquered
table. A lacquer shows it sharply. A satin or brushed finish shows a broad glow.

```tsx
<SurfaceCanvas
  lighting={{
    panel: { direction: 90, elevation: 75, width: 6, height: 50, softness: 0.5, brightness: 1, color: '#ffffff' },
  }}
/>
```

These are the defaults, so `panel: {}` draws the same one. `direction` works as the rim's does.
`elevation` runs from 0 to 90, which is straight behind the viewer. The nearer it is to 90, the
nearer a flat card shows the panel to the middle of the canvas. `width` and `height` are degrees as
seen from the card, and `softness` runs from 0, a crisp edge, to 1.

To place the panel by a point on the page, give it a light instead of a direction. A flat card then
shows the panel at that light's position:

```tsx
const windowLight = createSurfaceLight({ follow: 'pointer' })

<SurfaceCanvas lighting={{ panel: { at: windowLight } }} />
```

Sizes and places are angles, so they depend on the canvas's camera. Both entries start with a 42 degree
field of view. Change it with `camera={{ fov: 50 }}` on three.js and `fov={50}` on `/gpu`.

Without `panel`, finishes reflect a gray panel that Munari puts behind the viewer. Yours takes its
place on that canvas, so a black lacquer is black around the window. Matte cards such as paper get
slightly darker, because the gray panel also lit them. Text under a bright panel is hard to
read, so keep the panel off the words or lower its `brightness`.

## Light a Surface's edge

A Surface in the scene draws the effects in its `effects` list. `edgeLight()` draws a bright
line on the rounded outline and a soft glow around it. It works on either entry, over the
page's own look, a finish or a material of your own. A card that bends gets no outer glow.
The corners come from the element's CSS `border-radius`, and the light from the canvas's key:

```tsx
const keyLight = createSurfaceLight({ follow: 'pointer' })

<SurfaceCanvas id="cards" lighting={{ key: keyLight }} style={{ position: 'fixed', inset: 0 }} />
<Surface canvasId="cards" inScene={inScene} effects={[edgeLight()]}>
  <div style={{ borderRadius: 14, background: '#1b1b1d' }}>…</div>
</Surface>
```

Pass options as in `edgeLight({ outerGlow: 0 })`. `line`, `outerGlow` and
`innerGlow` set the strength of each part, from 0 for none, with 1 the default.
`highlightLength` is the length of the bright part in CSS px, and `color` replaces the key's
color. It suits dark cards on a dark page.

Munari reads the corners when it captures the content. If your code changes the radius
of a card in the scene, call the function `useSurfaceRefresh()` returns. `/gpu` follows a
change made inside the Surface by itself. After a change made outside it, such as a class on
a parent, change its `refreshKey`.

Give whatever the canvas draws behind the cards a `renderOrder` at least 1 lower than theirs,
or it can cover their outer glow. On three.js, a translucent object behind an
`alpha="opaque"` mesh always covers it.

The glow stops at the outline of any other Surface still on the page, so that card looks the
same when it lifts. It still falls on plain HTML cards. Where a menu lies over a Surface on the
page, the glow stops at the Surface's outline under the menu too.

## Draw an effect of your own

`defineSurfaceEffect` makes an effect to list beside these, as in
`effects={[edgeLight(), ring({ width: 3 })]}`.
[This guide](https://github.com/petekp/munari/blob/main/docs/surface-effects.md) shows how.

## Animate the scene

The canvas draws only when something asks for a frame, so an idle page costs no
GPU time. Munari asks for the frames its own captures, handoffs and resizes need.
Your animation runs in `useCanvasFrame`, asks for its first frame when its input
changes, and asks for the next one while it moves:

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

Use it instead of R3F's `useFrame`, whose `delta` includes the time the canvas sat
idle. Pass `frameloop="always"` to a canvas that never stops moving. On `/gpu`,
animate in the Surface's `onFrame`, which keeps frames coming while it returns
`true`.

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

## Guides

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
