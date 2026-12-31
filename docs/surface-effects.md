# Draw an effect of your own

A Surface draws the effects in its `effects` list around and over its content while it is in
the scene. The [README](../README.md#light-a-surfaces-edge) covers `edgeLight()`, and the
[`/gpu` guide](gpu-runtime.md#effects) covers `pageShadow()`. `defineSurfaceEffect` makes one
of your own, which you list beside them.

On three.js you write the effect as TSL nodes. This one draws a ring around the card:

```tsx
// ring.ts
import { defineSurfaceEffect } from '@petepetrash/munari'

export const ring = defineSurfaceEffect<{ width: number }>({
  name: 'ring',
  stage: 'behind',
  reach: ({ width }) => width + 6,
  nodes: async () => (await import('./ringNodes')).ringNodes,
})
```

```tsx
// ringNodes.ts
import { uniform, vec4 } from 'three/tsl'
import type { SurfaceEffectNodes } from '@petepetrash/munari'

export const ringNodes = ({ distance }: SurfaceEffectNodes) => {
  const width = uniform(1)
  const cover = width.mul(0.5).add(0.5).sub(distance.sub(width.mul(0.5).add(5)).abs()).clamp(0, 1)
  return {
    color: vec4(1, 0.5, 0.1, cover),
    update: (options: { width: number }) => { width.value = options.width },
  }
}
```

```tsx
<Surface canvasId="cards" inScene={inScene} effects={[edgeLight(), ring({ width: 3 })]}>
```

- `stage` is `'behind'`, under the cards, or `'front'`, over this one. Effects at the same stage
  draw in the order of the list.
- `reach` is the most the effect draws past the card's box, in CSS px. It can be a number.
- Munari fades the effect in after a lift and out before a landing, over 180 ms.
- Options hold plain data, so a list written inline changes nothing while its values stay the same.
- Its code loads with the first card that lists it. A lift waits for that for 500 ms at most.
- An effect whose code throws is reported and left out, and the card draws on. A later lift
  tries it again.
- An effect of your own does not draw on a card whose material moves its corners, or on a
  `Surface.Mesh` with its own geometry. In development the console says so.

On `/gpu`, the shader of an effect is a compiled material. The [`/gpu` guide](gpu-runtime.md#effects)
has the same ring written that way.
