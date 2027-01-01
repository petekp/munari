# Finishes

Tuned values for the `finish` prop, with a text color for each. Run
`npx munari add finishes`, or copy `finishes.ts` and `inks.ts`. They work with both entries.

```tsx
import { Surface } from '@petepetrash/munari/gpu'
import { lacquerCrimson } from './finishes'

const crimson = <Surface inScene finish={lacquerCrimson}><div className="card">Ruby</div></Surface>
const blue = <Surface inScene finish={{ ...lacquerCrimson, color: '#0d3b66' }}><div className="card">Ocean</div></Surface>
```

Import a preset by its own name, and your bundle leaves out the rest. The `finishes`
object holds them all by family and look, as in `finishes['lacquer-crimson']`.

## Style the content

Paint the content root with the variables Munari sets. On the page they give the root the
finish's color and a gradient close to the lit card, so the card looks complete while the
scene prepares. In the canvas they are clear, because the material draws the body.

```css
.card {
  background: var(--munari-body);
  background-image: var(--munari-body-image, none);
  box-shadow: var(--munari-body-shadow, none);
}
```

Your CSS sets the text color, and `inks.ts` has two for each preset. `inks[name].ink` is
the near-black or near-white with more contrast on the body color. `inks[name].quietInk`
is softer, for labels, and keeps 7:1 contrast wherever `ink` reaches it.

## Glass

The `glass-` presets show what the canvas drew behind the card, and `color` tints them.
Draw the scene behind the card first: give the glass card a higher `renderOrder`, on
`Surface.Mesh` or on the `/gpu` `Surface`. The page behind the canvas shows through without bending.

On the page, paint a glass card translucent, or it is a solid slab until it lifts:
`background: color-mix(in srgb, var(--munari-body) 55%, transparent)`.
