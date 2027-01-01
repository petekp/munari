# Decisions: Surface effects

Rules for the `effects` list, what a card draws around and over its content while it is in the scene. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="156"></a>

## #156 — A Surface draws its effects from one list

`effects={[pageShadow(), edgeLight()]}` replaced the `shadow` and `edgeLight` props on 2026-12-30. Each effect is a function an app imports, so a page downloads only the ones it lists. `defineSurfaceEffect` makes an effect of the app's own that follows the same rules. `pageShadow` is on `/gpu` alone.

One prop for each effect was rejected. Each prop needed its own loading, waiting, fading and landing code in both renderers, and an app could add none.

### The list

- The list is on the card. A canvas has none.
- Each factory defines a kind. Calling the same factory twice keeps the last entry in its own place. Two different factories draw independently, even if their names match. On `/gpu`, page shadows draw first. Custom effects in the same stage draw in list order.
- Options hold plain data and are compared by value, so a list written inline changes nothing while its values stay the same.
- An effect that leaves the list goes in one frame. The exception is a card that is landing. It keeps the effects it drew until the page has it back, and an effect added then waits for the next lift. Without that, `effects={[isOpen && edgeLight()]}` cut the light off in one frame as the card closed.
- An entry that no factory of this entry point made draws nothing. Development logs one error.

### The lift and the landing

The page shows no effects, so every one is at zero in the first and the last frame of the scene. `pageShadow()` follows the card's height. The others fade over 180 ms, and a landing waits for them for 500 ms at most.

An effect holds a lift, or a change of material, for 500 ms at most, the wait a lift already has for its capture ([#65](handoff.md#65)). On `/gpu` the wait for a new material is its own and starts once that material is built. On three.js the effects draw with shaders of their own, so a new material leaves them nothing to wait for. An effect that comes later fades in. Until 2026-12-30 an edge light whose download hung kept its card on the page for as long as it hung.

### An effect of the app's own

A custom effect owns a separate draw. It cannot change the source, the card's material, its shape, its pose or another effect. Use a material to shade the card itself. The app can change the pose or geometry through the renderer's frame API. See the [product principles](../product.md#decide-what-to-ship) for future additions.

- It draws on a flat plane around the card, as wide as its `reach`. The capture does not grow. Growing it was rejected, because every change of the content would upload the wider picture.
- It draws nothing on a card whose material moves its corners in the shader, or on a three.js mesh with its own geometry, because nothing outside the shader knows that shape. Development says so once for each effect. On `/gpu` it follows a card bent with `ctx.deform`.
- One that throws is reported with `reportError` and left out, and the card draws on. A later lift tries it again, on three.js once the scene has let the card go, about 300 ms after a landing. On three.js an error includes a TSL `Fn`, whose error three.js would log and then cover the card with a plain plane.
- The two entries share the definition but not the shader. `/gpu` takes a compiled material, and three.js takes nodes.
- On three.js, `'front'` effects draw from a pool of meshes made in order, because three.js breaks a tie of `renderOrder` and depth by the order the objects were made in. A fraction added to `renderOrder` was rejected: another card's order could fall between.

### Cost

Gzip bytes against the two props, measured on 2026-12-30:

| Page | First load | Loaded later |
| --- | --- | --- |
| `/gpu`, no effects | +91 | -21,088 |
| `/gpu`, page shadow | +138 | -9,978 |
| `/gpu`, page shadow and edge light | +429 | +999 |
| three.js, no effects, canvas in the first load | +184 | -7,735 |
| three.js, no effects, canvas loaded later | +2,111 | -8,863 |

About 350 B of the last row's growth is the list's own code. The rest comes from Vite splitting the page into seven files where it made five.

Main-thread time was measured on an M5 with four `/gpu` cards that draw both effects. It showed no difference from the two props: 0.076 ms less to 0.025 ms more a frame (95% interval). A list written inline and rendered every frame took 0.178 ms less than inline props. GPU time on an M2 was 0.068 ms less to 0.068 ms more, too wide to show that it is under the 0.05 ms limit set for it. Mounting the cards again in the same page showed no difference: 1.0 ms less to 0.5 ms more on the M5, and 2.1 ms less to 2.4 ms more on the M2. The first mount varied too much to judge. No three.js page with an edge light was measured for size or frame cost.

`surfaceEffects.test.ts` checks the wait, the landing, the order and an effect that throws on `/gpu`. `probe:effects-list` records every page frame of a lift and a landing on both renderers, with HTML-in-canvas and with snapDOM, and fails on each fault in its `sourcePatches.mjs`.
