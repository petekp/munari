# Capture engines

Munari ships two ways to turn your HTML into pixels. Both feed the same
textures, pointer routing and handoff; they differ in what they need from the
browser and what they can draw.

| | HTML-in-canvas (default) | snapDOM |
|---|---|---|
| Needs | HTML-in-canvas support; enabled by default in Chrome 157+ | any browser with a document |
| Draws | the live element | a rasterized copy of the subtree |
| What the texture follows | user input, layout/font/image changes, transition ends, and `useSurfaceRefresh()` | same, and a live `useElementCapture` re-captures at most ~4 times/s |
| Content that changes on its own — an animation loop, a ticker, a clock, video frames, async prop updates | requires `live` ([decisions #64](decisions/capture-pacing.md#64)); with `live`, captured every compositor paint | not followed, `live` or not ([decisions #64](decisions/capture-pacing.md#64)); a Surface ignores `live`, staying quiet with `liveFallback="freeze"` or native on the page with `liveFallback="page"`; call `useSurfaceRefresh()` when a change must show |
| Decorative motion inside the subtree | CSS animations, CSS transitions and Web Animations pause while the scene holds the content and resume where they stopped; a `live` part pauses during the lift and rewinds its motion on landing ([decisions #66](decisions/motion.md#66)) | **frozen**: paused in the scene, `live` or not, and captured at its first frame unless it is a transition ([platform #22](platform.md)) |
| Text caret | real, painted by the browser | drawn on the finished capture, blinking at Chrome's default rate ([decisions #140](decisions/caret.md#140)); a user's own blink rate is not followed, email and number fields that already hold text show none, and neither does an `ElementSurface` or `useElementCapture` copy |
| Text selection | real, painted by the browser | drawn in the capture as the browser paints it, updated at most 9 times a second during a drag ([decisions #91](decisions/caret.md#91)); a control in the browser's own look shows none, and neither does an `ElementSurface` or `useElementCapture` copy |
| `pointerRoute="auto"` | native: the browser hit-tests the real element through the pose | relay: pointer state arrives as twins |
| `mask-image` in the subtree ([authoring](authoring.md#no-mask-image-anywhere-in-a-drawn-subtree)) | blacks out the capture | not measured — write as if the same rule applies |
| Block placement | exact | within ~2px on a rare subtree ([platform #26](platform.md)) |
| Pixel match with the same DOM | pixel-exact, byte-identical | close, not exact: laid-out lengths snap to whole CSS pixels, so a fractional border loses weight and a rule on a half pixel lands one off ([platform #28](platform.md)); vertical geometry can sit up to two device pixels off |
| Sub-pixel CSS lengths | exact | a fractional `border-width`, padding or offset rounds to whole pixels; type and SVG strokes keep their fractions |
| Sharpness while a Surface moves | re-captured every frame | the last capture, resampled, until the box settles ([platform #27](platform.md)) |
| Input to texture, Knobs panel at dpr 2 | 12 ms | 37 ms for a change that lands on a quiet Surface; up to 150 ms more on one that is already re-capturing |
| Page-to-scene handoff | yes | yes, in every browser; a running CSS animation restarts where `Element.moveBefore` is missing (Safari) ([platform #29](platform.md)) |

HTML-in-canvas is the default engine. It needs no code, but the browser must
provide it (see [Requirements](../README.md#requirements)). To add snapDOM, install it and
enable it once, before you render:

```sh
npm install @zumer/snapdom
```

```ts
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()
```

That call keeps HTML-in-canvas when the browser has it and falls back to snapDOM
when it does not. Pass `{ always: true }` to force snapDOM everywhere, which is
what a cross-engine test run wants. Call it before the first `Surface` mounts.
A Surface that is already mounted keeps the engine it was built with.

For isolated text fields, snapDOM can replace a small region in a cached image:

```ts
enableSnapdomCapture({ isolatedTextInputs: 'input[data-munari-capture-region]' })
```

Mark eligible inputs with `data-munari-capture-region=""`. This declares that
value edits affect only pixels inside the input's border box. The field must
not change surrounding layout, counters or content through CSS state selectors.
Its capture area must be free of unrelated overlapping paint. Controls' Project
field is the [working example](https://github.com/petekp/munari/blob/v0.8.1/apps/lab/src/scenes/controls/Controls.tsx).

This opt-in keeps the original form and input nodes. It supports focused text
inputs with stable geometry and paint. Focus, other content changes, unsupported
effects, fractional density and `live` sources use full captures. CPU-backed
captures also use full images for outer shadows, outlines beyond five CSS
pixels, and regions that extend outside the root. Unrecognized snapDOM SVG
output disables region capture for that source and uses full images.

For compatible CPU-backed fields at two capture pixels per CSS pixel, the adapter checks
its first Canvas text rendering against the accepted SVG pixels. Matching fields
can then redraw text over a cached background without SVG serialization or
decoding. This path requires unscrolled, left-aligned ASCII text and supported
font settings. Other compatible edits reuse and decode the parsed region SVG. A change in scroll position or a character selecting
another declared font range requires a fresh region capture. Selected text requires a full capture. The font check
considers all declared families, so it can recapture an edit whose pixels would
have stayed safe to reuse.

Call the function returned by `useSurfaceRefresh()` for paint changes outside the captured subtree that
have no observed signal, including CSSOM edits and canvas redraws. The cache adds
one full-size RGBA bitmap and at most one parsed region SVG per initialized
source. Direct text drawing also retains a blank field bitmap and its decoded
SVG image. Its drawing canvas is connected to the document with `display:none`
so Chromium applies the field's font smoothing. CPU region capture uses another
bitmap bounded by the source dimensions.
Resident memory has not been measured. Texture uploads remain full-size.

Write once and the same code runs on both engines. Without `live`, both engines
follow user input on the content (typing, hover, focus, clicks, drags, scroll),
layout resizes, font/image loads, transition ends, and `useSurfaceRefresh()`,
while pausing declarative CSS/Web Animations in the scene. Changes nobody asked
for — a clock, an animation loop, or new props/data arriving from outside the
Surface after mount — require `live`. With `live`, HTML-in-canvas accepts every
compositor paint. snapDOM ignores a Surface's `live`, because each of its
captures is a full raster, so by default (`liveFallback="freeze"`) that content
holds still in the scene. Pass `liveFallback="page"` alongside `live` (or
`refresh="live"` on `/gpu`) when animated or `<video>` content should stay on
the native page DOM with zero capture sources on snapDOM while still entering
the scene under HTML-in-canvas. Call
the `useSurfaceRefresh()` function when a change must reach the scene on
snapDOM. `useElementCapture` takes the same `live` option because it also
maintains a copy of the native element; on snapDOM a live capture re-captures at
most about four times a second.

```tsx
<Surface inScene={inScene} live liveFallback="page"><Clock /></Surface>
```

After drawing canvas pixels, call the function returned by `useSurfaceRefresh()`.
The hook reads the enclosing Surface, or accepts a handle with
`useSurfaceRefresh(surface)`.

Refresh synchronizes retained content and requests captures for its mounted
HTML parts. It also works with `SceneSurface`. Rendering readiness and handoff
still wait for the resulting frames to be drawn. For a caller-owned canvas
used directly as a texture, use `FrameSurface` and publish complete frames.
For a directly captured scene source, refresh can also wake a script-created
Web Animation; keep `live` enabled for its later frames. Page preparation uses
structural copies, which reproduce CSS animations but do not clone script-created
Web Animations.

[Authoring](authoring.md) lists the content rules each engine adds.

## Which engine, and what it adds

Munari has two capture engines. Most of [Authoring](authoring.md) applies to both — a
content root still sizes itself, twins still carry hover and active state,
the mutation economy is still the mutation economy, and its rules on
the content root's own opacity and transform hold either way. The table at the top of this page lists what differs.

Everything else matches. A form field's `::after` and `::placeholder` are
absent from a snapDOM clone upstream ([platform #24](platform.md)) and Munari
puts them back, so an `appearance: none` checkbox keeps its tick and a
placeholder keeps its `text-transform` and tracking. The one rule that shim
cannot follow: **a field's `::before`/`::after` has to be absolutely
positioned.** A pseudo-element cannot be measured, so its box is only
recoverable from `left`/`top` against the field's padding box; a statically
positioned one is skipped and the library says so once in the console.

The row on content that changes on its own is the one to decide per Surface. snapDOM pays tens of
milliseconds of main thread for every capture, so it follows only what it can
afford by default: the user's own input on the content and the DOM changes that
answer it within 150 ms (a field re-rendering as it is typed in, a menu opening
on a click, a thumb following a drag), a layout resize, a webfont or image
landing, a transition or animation reaching its ends, and an explicit
`repaint()`. A change the content makes on its own — a bouncing element, a
clock, a feed, a canvas redrawn from a video — is not followed, and the texture
shows it as it was at the last capture. So is a change the app makes from
outside the Surface, which the source cannot tell from an animation: new props,
a store update, data that arrives after mount, a tweak panel or keyboard
shortcut elsewhere on the page writing into the content. Declare `live` on the `Surface`,
`Surface.HTML`, `SceneSurface` or `SceneSurface.HTML` whose content does that
and the scene must show it moving ([decisions #64](decisions.md)). HTML-in-canvas
then accepts every compositor paint. snapDOM ignores `live`, because each of its
captures is a full raster. A live Surface there holds still in the scene like any
other, and `useFreezeSurface()` turns true so your own clocks can stop with it.
Write once for both engines: add `live` where motion inside a Surface is the
point, and call `useSurfaceRefresh()` where an outside update must reach the
scene on snapDOM too.

The decorative-motion row is the one that will surprise you. An infinite keyframe
animation inside a snapDOM Surface signals `animationstart` once and nothing
after, so the capture holds one frame of it forever, `live` or not. A CSS
*transition* signals at both ends and lands its end state, which is why a
transition lands its end state on both engines. Anything else that has to keep
moving needs `live` on HTML-in-canvas. On snapDOM only `repaint()` on your own
schedule moves it, and each capture costs a full raster.

The pixel-match row is the one to weigh before choosing snapDOM for content
that sits beside its own DOM, and it is the one row you can author around.

snapDOM gets your DOM into a canvas by serializing it to an SVG and loading
that SVG as an image — the only route a library has. Chrome lays out an SVG
image in an isolated document pinned to dpr 1, so at dpr 2 every half pixel
the page resolves is quantized away before anything is drawn. Raising the
output resolution does not help: the snap has already happened. Glyph runs
still land on the same texels and text is the right size and shape; what
moves is anything whose own box falls on a half pixel. **A `1.5px` border
draws at `1px`** — a third of its weight gone. Beside the same DOM that reads
as a stroke thinning as a Surface crosses.

Only **laid-out** lengths are affected, and the split is worth knowing,
because most fractional CSS is fine. Measured at dpr 2 through the image path:

| you wrote | Chromium | Firefox | WebKit |
|---|---|---|---|
| `font-size`, `letter-spacing`, `line-height` — any fraction | exact | exact | exact |
| SVG `stroke-width` — any fraction | exact | exact | exact |
| `opacity`, and colors with alpha | exact | exact | exact |
| `border-width: 1.5px` | **1px** | **1px** | **1px** |
| `padding`, `height`, `top` at `.5` | **rounds up** | exact | **rounds up** |
| `height: 0.25px` | **1px** | 0.5px | **drawn as nothing** |

Type keeps its fractions everywhere, so a `12.5px` font size or a `0.16em`
tracking needs no thought. What rounds is geometry: a border, a padding, a
box's own size or offset.

So the rule is not "avoid half pixels" — it is:

- **Express sub-pixel WEIGHT as alpha on a whole-pixel box, never as a
  fractional length.** `height: 1px; opacity: 0.25` deposits exactly the ink
  `height: 0.25px` does and every engine agrees, where the fractional height
  rounds up in two engines and vanishes in the third. The same trick covers
  borders: `2px` at 75% alpha is the ink of `1.5px`, portably.
- **Draw a fractional stroke in SVG if you want it as geometry.** `stroke-width`
  is resolution-independent and survives untouched.
- Otherwise **give laid-out lengths whole pixels.**

A fractional POSITION that falls out of layout on its own — a row that lands on
a half pixel because of what is above it — has no lever, and does not need one:
it moves a hairline by a single device pixel and is not visible beside the page.

None of this constrains HTML-in-canvas, which never goes through an image and
reproduces fractional lengths exactly. Content that crosses in motion, or is
never shown beside the original, will not show any of this either.

The sharpness row needs no special markup. A moving Surface's texture drifts
within the density band `storeForBox` allows, and the settled frame is captured
at target density; re-capturing every intermediate step on snapDOM would drop frames.

`useSurfaceStatus().engine` names the engine a Surface is using, so a
component that must adapt can ask rather than guess. It is `null` when no
engine can run, and `reason` then says what to enable.
