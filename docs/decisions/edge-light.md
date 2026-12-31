# Decisions: a Surface's edge light

Rules for `edgeLight()`, the effect that draws light from the canvas's key along a Surface's rounded outline. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="146"></a>

## #146 — An edge light is drawn beside the card

`edgeLight()`, listed in `effects` ([#156](effects.md#156)), gives a Surface a thin bright line on its outline and a soft glow on both sides of it. It works on both entries, over the page's own look, a finish or a developer's own material, within the limits below. Munari reads the corners from the element's `border-radius` and the light from the canvas's key, so there is no shader or `bleed` to write. With `lighting="none"` there is no key, and no edge light.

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
  A neighbor still on the page lies under the canvas, so no draw order keeps the glow off its face. Until 2026-12-25 the glow lit that face, and left it in one frame when the neighbor lifted: from 40.5 to 27 of 255, 8 px in from a 14 px corner. The landing brought it back in one frame (three.js and `/gpu`, the M2). Now the glow stops at the outline of every card on the page that would cover it in the scene.
  The glow draws half an order before its card, and on three.js in the card's own pass, opaque or translucent. So what lies behind the cards needs a `renderOrder` at least 1 lower than theirs, or it can cover the glow. Drawing the glow later would show it over such a ground, but also on the face of a neighbor.
- The line and the inner glow draw over the card, on the card's own geometry.

Both use a screen blend, so they only brighten what the canvas holds. Over an empty canvas they lie on the page as a translucent color. A colored light there can lower the page's other channels, so the look suits dark pages.

### Where the glow stops

Every Surface adds its page copy to one shared list, `packages/react/src/lib/pageCards.ts`. A page with no edge light does nothing else for it. When a glow is about to draw, `pageCardCuts.ts` reads what each card on the list paints, and the glow's shader draws nothing there.

- A card is what it paints. The read starts at the Surface's element and goes in to the first opaque box of each branch, with its rounded corners, its opacity and any `overflow` around it. So a page slot wider than its card leaves the ground beside the card lit.
- A card is not cut once the scene shows it, or on the frame that lifts it, because its own draw covers the glow from then on.
- A card that contains the lit one is its ground, and stays lit. So does a card whose `renderOrder` puts it under the lit one.
- While a glow shows, a change to what a card paints on the page draws the canvas before the browser's next paint, so a card that scrolls or restyles never shows the old cut. This covers its box, its opacity, background and corners, and the overflow around it, whether an attribute, a hover, a stylesheet that loads or an animation changed them. A rule that a script edits inside a loaded stylesheet shows at the canvas's next draw.

Two other designs were rejected. A slower change of the glow on the face still shows a change. A second glow drawn above the lifted card would cost the text contrast there, which the glow is kept off a neighbor's face for.

### The lift and the landing

The page copy has no edge light. So the light fades in over 180 ms once the canvas shows the card, and a landing waits for it to fade out, for at most 500 ms.

The light always starts from nothing. A `SceneSurface` fades in as it appears, and so does a light turned on for a card already in the scene, once its code and shaders are ready. Taking `edgeLight()` off the list removes the light in one frame, on both renderers. A card that is landing keeps its light until it has landed.

### Loading

The code loads the first time a Surface on a lit canvas lists `edgeLight()`, and that Surface's first frame waits for it for 500 ms at most. A light that comes later fades in. If the load fails, the card draws without its light.

### Cost

Measured on one Mac (the M2) in headless Chrome 159, at a device scale of 2, by `probe:edge-light-cost`.

| The light adds | three.js | `/gpu` |
|---|---|---|
| Four cards in the scene: render-pass time on the GPU, each frame | 0.87 ms (0.53 without the light) | 0.99 ms (0.24 without) |
| Four cards in the scene: main thread, each frame | 0.5 ms | 0.4 ms |
| Two in the scene beside two on the page: render-pass time, each frame | 0.71 ms (0.52 without) | 0.57 ms (0.21 without) |
| Two in the scene beside two on the page: main thread, each frame | 0.7 ms | 0.6 ms |
| From the request to lift until all four show | 60 ms, 95 % interval 51 to 69 (86 without) | under 3 ms (68 without) |
| From navigation until cards that start in the scene show | 63 ms, 95 % interval 58 to 69 (568 without) | under 7 ms (134 without) |
| Longest gap between animation frames in the 500 ms after the request to lift | 21 ms, 95 % interval 11 to 31 (30 without) | under 3 ms (24 without) |

"Under" bounds the average added time, not every lift. It is the upper end of the 95 % interval, rounded up. The page shows the cards while a lift waits, and the light then fades in over 180 ms. The frame rows are means over twelve page loads, too few to say how much they vary from load to load. The first-frame rows come from one run of ten pairs. The render-pass rows leave out copies, compositing and the GPU process's own CPU time. The GPU's clock was not recorded and probably runs slow under so light a load, which would raise those times. The gap row misses stalls inside the GPU process. The first-frame rows leave out the time to download the light's code, and shaders that macOS kept from an earlier run may lower them.

Part of the frame cost is for stopping the glow at the cards on the page. Runs of the commit before that rule alternated with these, and the difference is what the rule adds to a frame:

| The rule adds | three.js | `/gpu` |
|---|---|---|
| Four cards in the scene: main thread | about 0.3 ms | about 0.2 ms |
| Four cards in the scene: render-pass time | under 0.1 ms | about 0.2 ms |
| Two in the scene beside two on the page: main thread | about 0.4 ms | about 0.4 ms |
| Two in the scene beside two on the page: render-pass time | about 0.3 ms | about 0.2 ms |

A canvas at rest draws nothing. It only compares the styles of the page cards, when an event or a DOM change could have altered them. With two cards on the page there are two glows, not four, so those rows do not compare with the four-card ones.

A Surface without an edge light adds no draw and loads none of the light's code. It only adds its page copy to the shared list, once, when it mounts. That list is about 0.3 kB of the code a three.js page loads first, and 0.1 kB on `/gpu` (gzip). A page that loads `SurfaceCanvas` later loads 1.0 kB more first, mostly because its bundler splits shared code into more files.

### Limits

- The glow still falls on a plain HTML card, because Munari only knows about Surfaces.
- The glow stops at the outline of a page card even where something else on the page lies over that card, such as an open menu.
- A page card that paints no background, such as bare text, is not cut. A translucent one keeps the part of the glow that its background lets through. A CSS `box-shadow` around a card is not cut either.
- A background image, a picture or a canvas counts as filling its box. A rotated card is cut to its bounding box, an oval corner is treated as a round one, and the rounded corners of an `overflow` clip, `clip-path` and masks are ignored.
- A page card that lifts into another canvas is always cut, though the scene there may not cover the glow.
- On three.js, the `renderOrder` of a Group around a `Surface.Mesh` is not counted when its page copy is compared with a glow.
- A bent card, or one with its own geometry, has the line and the inner glow and no outer glow. A flat card that starts to bend loses its outer glow in one frame, and gets it back in one frame when it is flat again.
- three.js draws every opaque object before the translucent ones, whatever their `renderOrder`. So a translucent object behind an `alpha="opaque"` mesh always covers its outer glow.
- On three.js, a key that follows the pointer starts to listen when the first finish or edge light on the canvas mounts. A light turned on later stands at the key's rest position until the pointer next moves.
- A material that draws another color than the capture under the line gets an approximate strength there.
- On three.js, an orthographic camera gets no edge light, with a warning in development.
- On `/gpu`, a material that moves its vertices and exposes no vertex stage gets no edge light.
- On a demand canvas, each move of the key draws a frame.

`edgeLightLaw.test.ts`, `surfaceEdgeLightDraw.test.ts`, `pageCardCuts.test.ts`, `surfacePadDraw.test.ts` and `finishManifestsWeld.test.ts` check the rules. `probe:edge-light-neighbours` checks every page frame of a lift and a landing beside a glow. `probe:edge-light-cost` measures the cost. No automated check covers the look.
