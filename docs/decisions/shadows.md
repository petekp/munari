# Decisions: Surface shadows on `/gpu`

Rules for how a `/gpu` Surface's CSS box-shadow and its cast shadow share the screen as the card rises. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="103"></a>

## #103 — A `/gpu` Surface fades its CSS shadow with altitude only when `shadow` sets `fadeCssShadow`

By default a lifted card keeps its CSS box-shadow at full weight beside the cast shadow. With `fadeCssShadow`, the CSS shadow's weight falls along a smoothstep from 1 at rest to 0 at 36 px of altitude, while the cast shadow fades in over the same span (`gpu/surfaceShadow.ts`).

Where the shadow pass draws the CSS layers, the weight applies to them. Where the plane draws the capture's pad (#97), the store holds the outline over the shadow. So a second capture isolates the shadow (`gpu/surfaceShadowApart.ts`), in a chunk that loads only for a Surface that sets the option.

That capture paints two twin elements at the store's size. Both hold the root's outlines over a black box of the root's radii, and one also paints the outer shadows. Their difference is exactly the shadow's part of the store, and the plane subtracts its faded share. The black box takes the alpha of the backgrounds the shadow falls behind. Without it the result was wrong at the rounded corners. At rest the plane draws the store unchanged, so a handoff frame is the store's.

When the chrome changes, the plane keeps its previous paint until the twins hold the new chrome and their material is built. If the twins fail, the plane draws the store with its shadow. It does the same after a resize or density change until they catch up.

### Limits

- The twins draw the first shadow on the chain, on the first radii. An elliptical corner's shadow is drawn circular, and a second element's shadow does not fade.
- A shadow layer whose colour `measureSurfaceChrome` cannot read stays.
- A faded card with a custom material keeps a trace of the shadow in its antialiased corners, because the card's own draw cuts them from the store.

`surfaceShadow.test.ts`, `surfaceShadowApart.test.ts` and `probe:gpu-pad-transitions`, with its `shadow-weight` fault, check this. `probe:gpu-pad` checks the pixels by hand.
