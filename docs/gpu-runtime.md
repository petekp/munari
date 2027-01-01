# The `/gpu` runtime

`@petepetrash/munari/gpu` draws Surfaces with WebGPU directly, without Three.js. The
[README](../README.md#install) covers installing it and a first Surface. This page
explains the props whose types do not say enough.

## The canvas

Put the page content that belongs together inside one `SurfaceCanvas`. It renders a
`position: relative` wrapper and draws over it.

- In long content, the canvas covers the viewport and `overscan` px around it, 320 by
  default. A Surface gets its GPU resources within 640 px of the viewport and gives them
  up beyond 960 px. With snapDOM it also wakes further Surfaces while the page rests, and keeps them. `overscan={-1}` turns both off
  ([decision #86](decisions/canvas-frames.md#86)).
- On a software GPU, Surfaces stay on the page. Pass `softwareRendering="allow"` to draw
  anyway, for example in CI.
- `onReady` runs when the renderer has started.

[Page layouts and canvases](page-layouts-and-canvases.md) covers scrolling panels,
stacking and several canvases.

## How a Surface looks

A basic `Surface` measures its content on the page. While the scene shows
it, the page reserves that space. A percentage width inside the captured
HTML can still refer to its original box when the parent shrinks. For a
card that must follow a changing container, pass `size={[width, height]}`
in CSS pixels and update it from the app's layout.

- `finish` gives it a lit physical material. `material` takes a manifest you compiled
  with the [CLI](../packages/cli/README.md), and `uniforms` sets its values. When a
  material's vertex stage moves vertices, pointer input still lands on the flat plane. Bend
  with `ctx.deform` instead when the content takes input.
- `effects` lists what the scene draws around and over the card. See [Effects](#effects).
- `bleed` widens the drawn area past the content box, in CSS px.
- `renderOrder` stacks Surfaces on a canvas. A higher value draws on top and takes the
  pointer first.
- `resolution="auto"`, the default, captures one texel for each device pixel.

## Effects

```tsx
import { Surface, edgeLight, pageShadow } from '@petepetrash/munari/gpu'

function Tile({ active, children }: { active: boolean, children: React.ReactNode }) {
  return (
    <Surface inScene effects={[pageShadow(), active && edgeLight()]}>
      {children}
    </Surface>
  )
}
```

- `pageShadow()` casts a shadow on the page that grows as the card rises.
  `pageShadow({ fadeCssShadow: true })` also fades the CSS box-shadow out.
- `edgeLight()` puts light along the rounded outline, from the canvas's key. It needs no
  `bleed` ([decision #146](decisions/edge-light.md#146)).
- `false`, `null` and `undefined` draw nothing. When two entries come from the same factory, the last one wins. Effects in the same stage draw in list order. Keep options as plain data.
- The page shows no effects, so each one fades with the card's lift and landing. A card that lands
  keeps its effects until the page has it back, even when the same render drops them.
- The effects' code loads with the first card that lists them. A lift waits for it for 500 ms at
  most, and an effect that comes later fades in.

`defineSurfaceEffect` makes a draw behind or in front of the card. It cannot replace the card's material or deform its mesh. Compile its shader with the
[CLI](../packages/cli/README.md), as a custom material is:

```ts
// ring.material.ts
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { EffectFragmentIn, createMaterialUniformLayout, defineEffectMaterial } from '@petepetrash/munari-cli/author'

const RingUniforms = d.struct({ width: d.f32 })
const layout = createMaterialUniformLayout(RingUniforms)

const shade = tgpu.fn([EffectFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const u = layout.$.u
  const cover = std.clamp(u.width * 0.5 + 0.5 - std.abs(ctx.distance - 5 - u.width * 0.5), 0, 1)
  return d.vec4f(1, 0.5, 0.1, cover)
})

export default defineEffectMaterial({
  name: 'ring',
  uniforms: { schema: RingUniforms, layout, initial: { width: 3 } },
  shade,
})
```

```ts
// ring.ts
import { defineSurfaceEffect } from '@petepetrash/munari/gpu'
import type { RingUniforms } from './ring.material.gen'

export const ring = defineSurfaceEffect<{ width: number }, RingUniforms>({
  name: 'ring',
  stage: 'behind',
  reach: ({ width }) => width + 6,
  material: async () => (await import('./ring.material.gen')).ringManifest,
  uniforms: ({ width }) => ({ width }),
})
```

- `stage` is `'behind'`, under the cards and over their shadows, or `'front'`, over this card.
- `reach` is the most the effect draws past the card's box, in CSS px.
- `shade` returns a linear color and its alpha. Munari encodes it and fades it.
- `uniforms` runs each frame. It also gets the card's size, corner radii and height above the page.
- An effect whose code throws is reported and left out, and the card draws on. The next lift
  tries it again.
- An effect of your own does not draw on a card whose material moves its corners in the shader.
  In development the console says so. A card you bend with `ctx.deform` keeps it.

## The first lift

The first lift of a card needs its shaders compiled, which can take over a second. A
`Surface` or `ElementSurface` that rests on the page compiles them itself, while the page
is idle and the canvas draws nothing. You write nothing for it, and cards that look alike
share the work.

A lift in the first seconds of a visit can come before the shaders are ready. The card
stays on the page until they are, and Safari can freeze the page meanwhile. The same
happens at every first lift on a canvas that never stops drawing.

`Surface.Prewarm` does this for a card that is not on the page yet, such as one that
mounts when it is pressed. Give it one entry for each kind of card, with the props that
change how the card is drawn. This example uses the `glass-refract` preset.
Run `npx munari add glass-refract` and put the component in `src` with the default configuration.

```tsx
import { Surface, SurfaceCanvas, pageShadow } from '@petepetrash/munari/gpu'
import { glassRefractManifest } from './materials/glassRefract.material.gen'

const GLASS = { material: glassRefractManifest, effects: [pageShadow()] }

export function Preview({ open }: { open: boolean }) {
  return (
    <SurfaceCanvas>
      <Surface.Prewarm surfaces={[GLASS]} />
      {open && (
        <Surface {...GLASS} inScene>
          <article style={{ width: 300, height: 140 }}>Selectable content</article>
        </Surface>
      )}
    </SurfaceCanvas>
  )
}
```

- An entry takes `finish`, `material` or `materialFactory`, and `effects`.
  Cards that differ only in `uniforms`, color or roughness share one entry.
- `motion` says how the card moves. The default, `'moves'`, covers a card you turn. Use
  `'bends'` when `onFrame` calls `ctx.deform`, and `'none'` when the card stays flat.
- Outside the canvas, name it with `canvasId`.
- The list is read once. Changing it later compiles nothing more.
- `onReady` runs once the canvas has nothing left to compile. It never runs where WebGPU
  is missing or the canvas never stops drawing, so do not hold the page for it.

[Decision #155](decisions/pipelines.md#155) says what still compiles at a lift.

## Move and bend it with `onFrame`

Your app supplies the pose, gesture or animation. For a value that changes outside React,
[subscribe to changes](observing-a-surface.md#external-values-on-webgpu) and call
`requestGpuFrame(canvasId)` to wake the canvas. Keep easing and timing in the app.

`onFrame` runs before each draw. Set the pose on its context, and return `true` to ask
for another frame. An `onFrame` that throws goes to `reportError`, and only that Surface
misses the frame.

- `ctx.deform` bends the mesh, in content pixels. `segments={[columns, rows]}` sets how
  finely. Pass an array of cuts between 0 and 1 for an axis to put short cells where the
  bend is tight.
- `screenToPlane(clientX, clientY, viewport, z, out)` maps a client point onto the plane at
  `z`, and `planeToScreen(point, viewport)` maps back. The scene's origin is the centre of
  the canvas. Pass `ctx.viewport`, or `getCanvasViewport(canvasId)` outside a frame, which
  is `null` until the canvas has a renderer.
- `matchDomPose(rect, viewport, size)` returns the pose that draws a Surface over any
  element's client rect. Use it with `placement="manual"`.

### Share motion across Surfaces

Use `ctx.sample(read)` when several Surfaces draw one moving object. For example, a
rail and a thumb can read the same spring. Give both callbacks the same function.

```tsx
import type { ReactNode } from 'react'
import { Surface } from '@petepetrash/munari/gpu'

function Control({ read, rail, thumb }: {
  read: (nowMs: number) => { fill: number; x: number; moving: boolean }
  rail: ReactNode
  thumb: ReactNode
}) {
  return (
    <>
      <Surface inScene onFrame={ctx => {
        const pose = ctx.sample(read)
        ctx.setPose({ ...ctx.basePose, sx: pose.fill })
        return pose.moving
      }}>{rail}</Surface>
      <Surface inScene onFrame={ctx => {
        const pose = ctx.sample(read)
        ctx.setPose({ ...ctx.basePose, x: ctx.basePose.x + pose.x })
        return pose.moving
      }}>{thumb}</Surface>
    </>
  )
}
```

When an input changes the target, call `requestGpuFrame(canvasId)`. The first sample
takes the current `performance.now()` time. Munari runs each reader once for that
draw and shares its result by reference. Treat it as read-only. Two inline functions
are two different readers. The next draw samples again, even for a manual step of zero.
If a reader throws, each call with that reader throws the same error for the rest of
this draw. Each Surface that lets it escape misses the draw. Unrelated callbacks still run.

The reader gets real time even on a manual canvas. For a controlled replay, have the
reader use your simulation clock. [Decision #158](decisions/motion.md#158) covers
the lifetime of a sample and what happens when a reader throws.

## When the canvas draws

The canvas draws on demand. A Surface asks for a frame when its content, props or pose
change. A canvas with an `onFrame` draws while the page scrolls, also when that `onFrame`
only animates. Without one, a scroll draws the canvas only when a card moves against it,
leaves the page's plane, reflects or shows a light. Moving a light from `createSurfaceLight()` redraws it only when one reads the light.

For motion with no end, share a clock from `createRestClock()` and call
`useRestClock(clock)` inside the canvas. The clock starts to slow 5 s after the last
input, and the canvas stops drawing when it stops.

## Bind a video, canvas or data texture

`createDynamicManifestDriver(manifest, slots, options?)` binds textures that change while
the page runs. Each slot has a `kind`:

- `'video-copy'` copies each new video frame into a texture. Use it when the shader reads
  the video more than once per pixel.
- `'external-texture'` reads the video directly, with `textureSampleBaseClampToEdge()`.
  `fallback` names the manifest to draw while no frame is ready.
- `'surface-texture'` reads another Surface's capture, as below.

In a render pass of your own, import a frame with
`importExternalVideoTexture(renderer.device, video)` in the task that submits it.

## Show one Surface inside another

`<Surface textureRef={ref} drawInScene={false}>` lends its capture and draws nothing
itself. Pass the ref to a `'surface-texture'` slot of the material that shows it. With
`boxUniform`, the slot writes where the box lies in the texture into a uniform of yours,
because the texture can be larger than the box.

The sampling material reads the texture in every draw that shows it. When no draw does,
the page shows the Surface again. It must not write color while the lent Surface lifts
([decision #95](decisions/sampled-surfaces.md#95)).

## Input

`pointerRoute="auto"`, the default, lets the browser hit-test the real element while the
Surface is flat, faces the camera, is on screen and is not covered. Tilted is fine.
Otherwise, and always on snapDOM, Munari relays the input. `'relay'` always relays.

While Munari relays a press, the browser's `pointermove`, `pointerup` and `pointercancel`
stop before `window`. Add `window` listeners that need them with `{ capture: true }`.

## ElementSurface

`ElementSurface` draws a copy in the place of an element you already render.
Once the scene draws the copy, the element keeps its layout but is hidden and inert. It
comes back when the Surface lands or unmounts. With `exclusive={false}` it stays visible
and usable, and the canvas draws over it.

Run `npx munari add bleed-glow` for the following example in `src`.

```tsx
import { useState } from 'react'
import { ElementSurface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { bleedGlowManifest } from './materials/bleedGlow.material.gen'

export function Article() {
  const [article, setArticle] = useState<HTMLElement | null>(null)
  return (
    <SurfaceCanvas id="article">
      <article ref={setArticle}>Article text</article>
      <ElementSurface canvasId="article" element={article} inScene material={bleedGlowManifest} bleed={32} />
    </SurfaceCanvas>
  )
}
```

It takes the `Surface` props except `children`, `size`, `target`, `liveFallback`, `pointerEvents` and `pointerRoute`. `exclude` leaves a subtree out by selector. The copy takes no input.
While the element is hidden, the copy's text can be selected and found in the page, except
text inside links, buttons and other controls.

- `refresh` says what the copy follows: every DOM change by default, and running animations
  too with `"live"`. `"manual"` follows only the user's input and changes from outside the
  element, such as its size, stylesheets and fonts. Until a new copy finishes, the
  scene shows the last one, and `status.copyBehind` is true.
- Put `will-change: transform` on the element, so its text looks the same before and after
  ([authoring](authoring.md#the-page-slot-is-a-layer)).

`onStatusChange` reports a refusal. The codes in
[Element capture](element-capture.md#content-that-cannot-be-captured) apply, and three more:

| `reason` | Why |
| --- | --- |
| `placement-scroll` | The element scrolls, or stays fixed, apart from the canvas. Put both in the same scroll container. |
| `placement-transform` | The element or an ancestor is rotated, skewed or flipped. |
| `placement-effect` | The element has a blend mode, or an ancestor the canvas is not in has opacity, a filter, a blend, a mask or a clip that cuts it. |
