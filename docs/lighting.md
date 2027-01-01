# Finishes and lighting

Start with a [Surface on the page](../README.md#your-first-surface).
A finish shades the card. The canvas supplies the light. An edge light
uses the same light source to draw along the outline.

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
in your own CSS. The [finishes recipe](../registry/finishes/README.md)
has tuned presets to copy, such as lacquer, velvet, paper and glass.

`detail` adds relief, such as brushed grooves or paper fibers. `angle` turns it, in
degrees clockwise as CSS `rotate()` does, and the highlight of `anisotropy` turns with
it. Brushed grooves run across the card until you turn them:

```tsx
import type { SurfaceFinish } from '@petepetrash/munari/gpu'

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
import { SurfaceCanvas } from '@petepetrash/munari/gpu'

const studio = <SurfaceCanvas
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
import { SurfaceCanvas } from '@petepetrash/munari/gpu'

const studio = <SurfaceCanvas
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
import { SurfaceCanvas, createSurfaceLight } from '@petepetrash/munari/gpu'

const windowLight = createSurfaceLight({ follow: 'pointer' })
const studio = <SurfaceCanvas lighting={{ panel: { at: windowLight } }} />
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
import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight } from '@petepetrash/munari/gpu'

const keyLight = createSurfaceLight({ follow: 'pointer' })

function LitCard({ children }: { children: React.ReactNode }) {
  return (
    <SurfaceCanvas lighting={{ key: keyLight }}>
      <Surface inScene effects={[edgeLight()]}>
        <div style={{ borderRadius: 14, background: '#1b1b1d' }}>{children}</div>
      </Surface>
    </SurfaceCanvas>
  )
}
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
