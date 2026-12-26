# Decisions: a Surface's edge light

Rules for `edgeLight`, the light from the canvas's key along a Surface's rounded outline. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="146"></a>

## #146 — An edge light is its own Surface property, drawn beside the card

`edgeLight` gives a Surface a thin bright line on its outline and a soft glow on both sides of it. It works on both entries, over the page's own look, a finish or a developer's own material. Munari reads the corners from the element's `border-radius` and the light from the canvas's key, so there is no shader or `bleed` to write. With `lighting="none"` there is no key, and no edge light.

The light was first a field of `finish`. That gave the whole card a lit body, whose shade differed from the page's (21 against 28 of 255 on the example's cards), so the lift showed a color step. It also excluded a developer's own material.

### The defaults

| Field | Default | Reason |
|---|---|---|
| `line`, `outerGlow`, `innerGlow` | 1 | A strength of 1 is the look approved by eye on 2026-12-25. |
| `highlightLength` | 128 px | The length of the bright part in that look. |
| `color` | the key's color | One light has one color. |

`EDGE_LOOK` in `packages/core/src/chrome/edgeLight.ts` holds the look's other numbers for both renderers.

### The light at a corner

Each point takes the light of the nearest point on the outline. Round a corner, that mixes the light of the two sides that meet there, by the squares of the outward direction. Two simpler rules failed where four cards meet:

- Lit by the arc's own direction, one point of each corner faced the key and drew a bright ray.
- Lit by its own position, a point outside the corner fell out of both sides' light and left a dark cross.

The outline comes from `cardOutline.ts` on three.js and `surfaceCardOutline` in `packages/cli/src/finishReliefAuthor.ts` on `/gpu`, which the `edge` finish also uses.

### Two draws beside the card

The card's own draw does not change, so its face keeps its shade.

- The outer glow draws under every card of its card's render order. It lights the ground and other glows. On a neighbor's face it would cost the text contrast. It reaches 96 px past the box and fades to nothing before that, so it has no straight limit.
- The line and the inner glow draw over the card, on the card's own geometry.

Both use a screen blend, so they only brighten what the canvas holds. Over an empty canvas they lie on the page as a translucent color. A colored light there can lower the page's other channels, so the look suits dark pages.

### The lift and the landing

The page copy has no edge light. So the light fades in over 180 ms once the canvas shows the card, and a landing waits for it to fade out, for at most 500 ms. A `SceneSurface` has no page copy and starts lit.

### Loading

The code loads the first time a Surface on a lit canvas has an `edgeLight`, and that Surface's first frame waits for it. If the load fails, the card draws without its light.

### Limits

- The glow of a card in the scene also falls on a neighbor that is still on the page, because the canvas is above the page.
- A bent card, or one with its own geometry, has the line and the inner glow and no outer glow.
- A material that draws another color than the capture under the line gets an approximate strength there.
- On three.js, an orthographic camera gets no edge light, with a warning in development.
- On three.js, a light added to a card already in the scene appears without the fade. On `/gpu` it fades in while its code first loads.
- On `/gpu`, a material that moves its vertices and exposes no vertex stage gets no edge light.
- On a demand canvas, each move of the key draws a frame.

`edgeLightLaw.test.ts`, `surfaceEdgeLightDraw.test.ts` and `finishManifestsWeld.test.ts` check the rules. `probe:edge-light-cost` measures the cost. No automated check covers the look.
