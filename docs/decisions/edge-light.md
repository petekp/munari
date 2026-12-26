# Decisions: a Surface's edge light

Rules for `edgeLight`, the light from the canvas's key along a Surface's rounded outline. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="146"></a>

## #146 — An edge light is its own Surface property, drawn beside the card

`edgeLight` gives a Surface a thin bright line on its outline and a soft glow on both sides of it. It works on both entries, over the page's own look, a finish or a developer's own material, within the limits below. Munari reads the corners from the element's `border-radius` and the light from the canvas's key, so there is no shader or `bleed` to write. With `lighting="none"` there is no key, and no edge light.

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

### When the corners are read

The corners come from the capture, so a new `border-radius` reaches the light with the next one ([#64](capture-pacing.md#64)). Until then a card in the scene and its light keep the old corners, and the new ones appear when the page takes the card back.

The root entry does not follow a change the app's code makes while the card is in the scene. Call the function `useSurfaceRefresh()` returns after it. `/gpu` follows any DOM change inside the Surface. It does not see one made outside, such as an attribute on an ancestor that a CSS rule reads. Change `refreshKey` after one of those.

### Two draws beside the card

The card's own draw does not change, so its face keeps its shade.

- The outer glow draws under every card of its card's render order. It lights the ground and other glows. On a neighbor's face it would cost the text contrast. It reaches 96 px past the box and fades to nothing before that, so it has no straight limit.
  The glow draws half an order before its card, and on three.js in the card's own pass, opaque or translucent. So what lies behind the cards needs a `renderOrder` at least 1 lower than theirs, or it can cover the glow. Drawing the glow later would show it over such a ground, but also on the face of a neighbor.
- The line and the inner glow draw over the card, on the card's own geometry.

Both use a screen blend, so they only brighten what the canvas holds. Over an empty canvas they lie on the page as a translucent color. A colored light there can lower the page's other channels, so the look suits dark pages.

### The lift and the landing

The page copy has no edge light. So the light fades in over 180 ms once the canvas shows the card, and a landing waits for it to fade out, for at most 500 ms.

The light always starts from nothing. A `SceneSurface` fades in as it appears, and so does a light turned on for a card already in the scene, once its code and shaders are ready. Turning `edgeLight` off removes the light in one frame, on both renderers.

### Loading

The code loads the first time a Surface on a lit canvas has an `edgeLight`, and that Surface's first frame waits for it. If the load fails, the card draws without its light.

### Cost

Measured on one Mac (the M2) in headless Chrome 159, at a device scale of 2, by `probe:edge-light-cost`.

| Four lit cards add | three.js | `/gpu` |
|---|---|---|
| Render-pass time on the GPU, each frame | 0.80 ms (0.57 without the light) | 0.77 ms (0.33 without) |
| Main thread, each frame | 0.4 ms | about 0.1 ms |
| From the request to lift until all four show | 61 ms, 95 % interval 54 to 68 (97 without) | under 2 ms (69 without) |
| From navigation until cards that start in the scene show | 58 ms, 95 % interval 53 to 64 (575 without) | under 12 ms (130 without) |
| Longest gap between animation frames in the 500 ms after the request to lift | 13 ms, 95 % interval 7 to 18 (36 without) | under 3 ms (24 without) |

"Under" bounds the average added time, not every lift. It is the upper end of the 95 % interval, rounded up. The page shows the cards while a lift waits, and the light then fades in over 180 ms. The frame rows are means over three page loads, too few to say how much they vary from load to load. The `/gpu` main-thread cost is not established and could be zero. The render-pass row leaves out copies, compositing and the GPU process's own CPU time. Its clock was not recorded and probably runs slow under so light a load, which would raise those times. The gap row misses stalls inside the GPU process. The first-frame rows leave out the time to download the light's code, and shaders that macOS kept from an earlier run may lower them.

A Surface without `edgeLight` adds no draw and loads none of the light's code.

### Limits

- The glow of a card in the scene also falls on a neighbor that is still on the page, because the canvas is above the page. When that neighbor lifts, the glow disappears from its face in one frame. At the landing it appears again in one frame.
- A bent card, or one with its own geometry, has the line and the inner glow and no outer glow. A flat card that starts to bend loses its outer glow in one frame, and gets it back in one frame when it is flat again.
- three.js draws every opaque object before the translucent ones, whatever their `renderOrder`. So a translucent object behind an `alpha="opaque"` mesh always covers its outer glow.
- On three.js, a key that follows the pointer starts to listen when the first finish or edge light on the canvas mounts. A light turned on later stands at the key's rest position until the pointer next moves.
- A material that draws another color than the capture under the line gets an approximate strength there.
- On three.js, an orthographic camera gets no edge light, with a warning in development.
- On `/gpu`, a material that moves its vertices and exposes no vertex stage gets no edge light.
- On a demand canvas, each move of the key draws a frame.

`edgeLightLaw.test.ts`, `surfaceEdgeLightDraw.test.ts` and `finishManifestsWeld.test.ts` check the rules. `probe:edge-light-cost` measures the cost. No automated check covers the look.
