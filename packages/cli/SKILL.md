---
name: munari-gpu
description: Write and compile TypeGPU shader materials for Munari, and use them with SurfaceCanvas and Surface from @petepetrash/munari/gpu.
---

# Munari `/gpu` materials and Surfaces

Keep the React component and its event handlers. For a built-in finish or edge light,
use `@petepetrash/munari/gpu` directly. This CLI copies editable recipes and compiles
custom materials and effects. Use the CLI version that matches the library.

A material shades the card. An effect draws behind or in front of it.
The app owns its gestures, animation library and timing. Munari draws the current
values and decides when to hand the component between the scene and the page.

## Start from a preset

```bash
npx munari init        # writes munari.json
npx munari list        # presets and other files to copy; [gpu] marks the /gpu ones
npx munari add foil    # copies foil.material.ts and foil.material.gen.ts
npx munari info --json # paths, frame uniforms, bind groups and local materials
```

## Write a material

Save this example as `customFinish.material.ts`. Compiling it creates `customFinish.material.gen.ts`, including the `CustomFinishUniforms` type used below.

Default-export `defineGpuMaterial`. Its `shade` function receives and returns straight linear RGB and alpha.
Munari samples the capture, rounds the corners, encodes sRGB, premultiplies, and discards clear pixels.

```ts
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { createMaterialUniformLayout, defineGpuMaterial, SurfaceFragmentIn } from '@petepetrash/munari-cli/author'

const uniformsSchema = d.struct({ strength: d.f32, tint: d.vec3f })
const layout = createMaterialUniformLayout(uniformsSchema)

export default defineGpuMaterial({
  name: 'custom-finish', // compiles to `export const customFinishManifest`
  uniforms: { schema: uniformsSchema, layout, initial: { strength: 1, tint: d.vec3f(1, 1, 1) } },
  shade: tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
    'use gpu'
    const u = layout.$.u
    return d.vec4f(std.mix(ctx.color, ctx.color.mul(u.tint), u.strength), ctx.alpha)
  }),
})
```

`shades: [first, second]` composes color functions at compile time. The second receives the first result as its color and alpha. To move hit targets with a bend, deform the mesh with `ctx.deform` in `onFrame`. A vertex shader alone cannot update hit testing.

The shader receives these inputs in `ctx`.

- `uv`: 0 to 1 across the card with y up. It runs past that range in the bleed.
- `color` and `alpha`: the captured HTML. Also `worldPos`, `worldNormal` and `localNormal`.
- `screenPos`: device pixels from the top left of the canvas.

`surfaceLayout.$.frame` holds:

| Field | Value |
|---|---|
| `mvp`, `modelWorld` | matrices |
| `size`, `viewport` | the card and the canvas, in CSS px |
| `radii` | corner radii in CSS px: top left, top right, bottom right, bottom left |
| `camera` | camera z, device pixel ratio, time in seconds, frame step in seconds |
| `cameraPos` | camera x, y, z in scene units. Start a direction to the viewer here: x and y change as a long page scrolls |
| `keyPos` | key light x, y, z in scene units, and brightness |
| `keySize` | key width and height, environment intensity, rim brightness |
| `rimDir`, `keyColor`, `rimColor` | rim light direction, and each light's color in linear rgb |
| `uvRect` | the bleed on each side, then the whole drawn size, as fractions of the card. `[0, 0, 1, 1]` without bleed |

A material that reads the time needs frames. Return `true` from the Surface's `onFrame`, or set `frameloop="always"`.

To read the capture yourself, use `sampleSurface(uv)`, or pass the uv through `surfaceTextureUv` first. The texture
can hold a margin around the card, so `munari check` rejects a raw read of `tex`.

To read what the canvas drew behind the card, set `needsBackdrop: true` and sample in screen uv:

```ts
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { backdropLayout, sampleBackdropLinearLod, SurfaceFragmentIn } from '@petepetrash/munari-cli/author'

const sampleBehind = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const pixels = std.textureDimensions(backdropLayout.$.tex)
  return sampleBackdropLinearLod(ctx.screenPos.xy.div(d.vec2f(pixels)), 0)
})
```

For a softbox light, copy the `lacquer-ltc` preset, which uses `createLtcMaterialLayout` and `ltcEvaluate`.
For your own vertex and fragment stages, use `defineManifestMaterial({ name, vertex, fragment })`. Pass the uv through
at `@location(0)`, and set `deformsVertices: true` when the vertex stage moves vertices, so the shadow follows them.

## Compile and check
```bash
npx munari compile       # writes *.material.gen.ts beside each *.material.ts
npx munari check --deep  # compiles again and fails on a difference; both skip files Git ignores
```

## Draw it

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, pageShadow } from '@petepetrash/munari/gpu'
import { customFinishManifest, type CustomFinishUniforms } from './customFinish.material.gen'
import '@petepetrash/munari/style.css'

const keyLight = createSurfaceLight({ follow: 'pointer' })

export function Demo() {
  const [inScene, setInScene] = useState(false)
  return (
    <SurfaceCanvas lighting={{ key: keyLight }}>
      <button type="button" onClick={() => setInScene(value => !value)}>Toggle</button>
      <Surface<CustomFinishUniforms>
        inScene={inScene}
        material={customFinishManifest}
        effects={[pageShadow()]}
        uniforms={{ strength: 0.8, tint: [1, 0.75, 0.45] }}
      >
        <article style={{ width: 320, height: 200, background: '#fff', color: '#111' }}>Your card</article>
      </Surface>
    </SurfaceCanvas>
  )
}
```

- For a panel that scrolls on its own, put the canvas inside the element with `overflow: auto`.
- A Surface outside the canvas takes `canvasId`, matching the canvas's `id`.
- `uniforms={{ strength: 0.5, tint: [1, 0.9, 0.8] }}` sets the material's values. A vector is an array.
- `effects={[pageShadow(), edgeLight()]}` draws around the card. `edgeLight()` lights its rounded outline from the canvas's key, with no `bleed`. A bent card has no outer glow. For an effect of your own, compile a `defineEffectMaterial` and give it to `defineSurfaceEffect`. It draws nothing on a card whose material moves its corners.
- `inScene` moves `phase` through `'page'`, `'lifting'`, `'gl'` and `'landing'`, and back to `'page'`. Start work that
  needs the scene when `onPresentationChange` reports `'scene'`.
- `onStatusChange` says why a Surface is not in the scene: `reason` is a refusal, and `waitingFor` is a wait that ends
  on its own. `formatSurfaceStatusReason` turns either into a sentence.
- Check HTML capture support with `supportsCapture()` or `useCaptureSupport()`. Neither confirms WebGPU readiness or whether a specific Surface is showing.
- The capture follows input, layout and DOM changes. `refresh="live"` also follows CSS animations and video. Add
  `liveFallback="page"` to keep that content on the page under snapDOM.
- To move one component between layout slots, render `<div ref={target.ref} />` in the current slot and pass
  `target={target}`. Get the target from `usePageTarget()`, or `createPageTarget()` outside a component.
- With HTML-in-canvas, an eligible flat, uncovered card can receive browser pointer events directly. On a bent card or under snapDOM, Munari relays them. Pair `:hover` and `:active` with `[data-hover]` and `[data-active]`.
- Mounted cards build their shaders while idle. For a card that mounts on press, add `<Surface.Prewarm surfaces={[…]} />`.
- The canvas draws on demand. Read external values in `onFrame` and call `requestGpuFrame(canvasId)` from the app’s change listener. Only return `true` from `onFrame` if another draw is needed.
- `createDynamicManifestDriver` binds a DOM, data or video texture. For a video, use `kind: 'video-copy'` when the
  shader reads it more than once per pixel, and `kind: 'external-texture'` otherwise.

The [`/gpu` guide](https://github.com/petekp/munari/blob/v0.11.0/docs/gpu-runtime.md) covers the rest.

## Step frames in a test

Mount the canvas with `id="inspect"` and `frameloop="manual"`. Both calls are synchronous:

```ts
import { settleGpuFrames, stepGpuFrame } from '@petepetrash/munari/gpu'

stepGpuFrame('inspect', 16)
const { settled } = settleGpuFrames('inspect', { dtMs: 16, maxSteps: 90 })
```

`settled` is true when nothing on the canvas asks for another frame. `getGpuHostStats('inspect')` counts the frames
drawn, and `paintStats()` counts the captures.
