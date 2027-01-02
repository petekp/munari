# Authoring for a Surface

A Surface draws ordinary HTML, with its real layout, focus and text selection. This page
lists the rules for markup that the scene also has to draw. The two capture engines
differ in a few of them: see
[Which engine, and what it adds](capture-engines.md#which-engine-and-what-it-adds).

## The content root declares its own pixel size

The root is captured at its own layout box. A root with nothing in flow, such as a
container whose children are all `position: fixed`, measures zero and draws blank, with
no error.

```html
<div style="width:400px;height:300px">…</div>
```

If you measure the root, use `offsetWidth` and `offsetHeight`.
`getBoundingClientRect()` includes any transform on it.

## Never animate the content root's own opacity or transform

The root's transform is not in its capture, and an animated opacity on the root can
leave an old capture on screen. Animate a descendant, or move the mesh
([platform #4](platform/capture.md#item-4), [#20](platform/hit-testing.md#item-20)).

Following a changing descendant can require repeated capture and upload.
Move a whole panel by changing its pose. See [external values on WebGPU](observing-a-surface.md#external-values-on-webgpu).

## The content root's outer ink

An outline or an outer box-shadow on the root paints outside its box. Two kinds of
Surface draw it in the scene:

- a flat `Surface.Mesh` with `alpha="source"` (the default) that cuts no corners
- a `/gpu` Surface, unless its material binds a video or shares no vertex stage, or the
  root's rounded corners belong to an inner element under one that paints

These do not, so the outline or shadow disappears at the lift:

- `useElementCapture`
- a `Surface.Mesh` with `alpha="opaque"`, with a radius of its own, with a material that
  moves vertices, or with your own geometry

There, inset the outline with `outline-offset: -1px` and leave the shadow off the root.
A descendant may carry either, if it stays inside the root's box. In development Munari
warns about an outline that will be cut off, except where a `Surface.Mesh` material moves
vertices. It does not warn about a shadow.

On `/gpu`, `effects={[pageShadow()]}` casts a shadow on the page, and
`pageShadow({ fadeCssShadow: true })` fades the CSS shadow out as the card rises. Decisions [#90](decisions/chrome.md#90) and
[#97](decisions/chrome-pad.md#97) have the full rules.

## A Surface adds one element to its parent

A page-backed Surface with its default placement adds a wrapper marked
`data-munari-surface-element`. Rules such as `.grid > *` and `:nth-child` count it.
On the Three.js entry, `pageClassName` and `pageStyle` style this wrapper.
On `/gpu`, use a parent element for layout. Put the visible border or background
on the content itself so the capture includes it.

A Surface without `size` follows its container's width, also while the scene shows it.
On `/gpu`, there are limits from the lift to the landing:

- In a flex row, in a `1fr` grid track or in a box that shrinks to its content, it gets
  no narrower than it was at the lift. Let it shrink with `min-width: 0` on the
  Surface's element, or `max-width: 100%` on the box.
- A box that shrinks to its content gets no wider than it was at the lift.
- In a row or grid that shares its width out by content, such as `flex: auto` items or
  `auto` tracks, it can keep its width or stop short of its width on the page.

## The page slot is a layer

The element that holds the content on the page has `will-change: transform`, so text
looks the same before and after a handoff. This has three effects:

- A descendant's `z-index` cannot lift it above page elements outside the Surface.
- A `position: fixed` descendant is placed against the Surface, not the viewport. Render
  a modal, toast or tooltip through a portal outside the Surface.
- An inline slot, `Surface.HTML as="span"`, is one box in the line and does not wrap.

An `ElementSurface` draws over an element you own and does not add the layer. Put
`will-change: transform` on that element yourself. Without it, text can change its
antialiasing when the Surface draws over it ([platform #41](platform/capture.md#item-41)),
and so can edges ([platform #52](platform/gpu-raster.md#item-52)). The same three
effects then apply to the element, and each layer takes memory.

## Popovers, modal dialogs and select pickers

HTML-in-canvas does not capture what the browser draws in its top layer: an open popover,
a modal `<dialog>` or the picker of a `<select>`. The browser draws it flat on the page,
above the canvas. A menu that must appear in the scene has to be an ordinary positioned
element ([platform #58](platform/capture.md#item-58)).

## Motion in the content is frozen for you

At lift, Munari pauses the content's running CSS animations, CSS transitions
and Web Animations. They resume when the page takes the content back.
Animations that start during the hold can run. On an engine that follows live
content, a live Surface resumes on its first scene frame
([decision #66](decisions/motion.md#66)).

Munari cannot pause a clock you run yourself, such as a `requestAnimationFrame` loop.
On the Three.js entry, stop it on `onFreezeChange(frozen)` or read `useFreezeSurface()`.
`onPresentationChange` is too late, because it fires after the capture. Do not start
motion from `onFreezeChange`: the page and the capture could disagree. `/gpu` has no
freeze signal, so such a clock runs on through the capture
([decision #67](decisions/motion.md#67)).

For motion that must not stop, use `useCarriedMotion` from
`@petepetrash/munari/advanced`. Your page style and your mesh read the same value each
frame, so the two agree. It runs on the main thread, and its canvas has to draw while it
moves: share a clock between its `clock` option and `useRestClock`, or set
`frameloop="always"`.

## No `mask-image` anywhere in a drawn subtree

A mask on any descendant turns the whole capture black, with no error. If a Surface
draws black, look for a mask first. CSS frameworks use them for scroll fades.
`apps/lab/src/shadcn.css` shows how to switch them off in one place.

## Which rules by id or name miss the scene

The scene can draw a copy of the content. Munari removes `id`, `for`, `form` and control
names from the copy and extends your CSS rules to match it, so `#card` and
`input[name="city"]` still work. Use a class where a rule cannot be extended:

- in a stylesheet from another origin without CORS headers. Munari warns about each one
  in development
- in a rule that tests for an empty name, such as `[name=""]`
- in a rule a script inserts into an existing `@media` or `@layer` block

## Pointer and focus state needs attribute twins

When Munari relays input, real `:hover` and `:active` do not reach the content. Munari
sets `[data-hover]` and `[data-active]` instead, so write both:

```css
.save:hover, .save[data-hover] { background: #000; }
```

A focus ring needs two more. Match `[data-focus-visible]`, which the copy carries for
the frame a `/gpu` Surface lifts. Exclude `[data-pointer-focus]`, which marks focus that
came from a relayed click. `packages/react/src/style.css` has the full list, with the
Tailwind form of each.

## `cursor` belongs on the content, not on the canvas

Munari copies the cursor of the element under the pointer onto the canvas, over any
cursor rule you wrote for the canvas. Set `cursor` inside the content. If your scene
draws its own pointer, set `cursor: none` on the root and its descendants.

## `touch-action` belongs only on the parts people drag

A touch on content the scene draws keeps the `touch-action` the content declares, as on the page. While content that blocks scrolling or pinching with `touch-action` is on screen in your scene, every touch on the page waits for the page's script before it scrolls, so set such a value only on the parts people drag. `auto` and `manipulation` block neither. An `<input type="range">` counts as such a part while Munari sends its presses itself, such as while its card is bent, drawn with snapDOM, or has `pointerRoute="relay"` ([slider.md](decisions/slider.md#touch)).

Content in a shadow root or an iframe is not checked ([decisions.md #131](decisions/press.md#131)).

## Keep forms and their controls together

A Surface stays on the page if a control in it has a `form` attribute, belongs to a form
outside the Surface, or is a named radio outside any form. Put the whole `<form>` inside
the Surface. [Status codes](native-fallback.md) lists the other content that stays on
the page.

## Focus and state styles: paint properties only

`FocusScene` sets `[data-focus]` and `[data-engaged]` on a unit's root. Style them with
outline, color and shadow. A border or padding changes the layout on every focus move.
Do the same for any short pulse.

## The mutation economy

Keep capture work separate from rendering work. Repainting HTML can require
a new upload and, on snapDOM, a new rasterization. A light, a material or a
camera can change while the captured HTML stays the same. Batch content updates.

In the scene, a root-entry Surface follows the user's input and layout, not a change your
code makes. After one, call the function `useSurfaceRefresh()` returns. A `/gpu` Surface
follows every DOM change unless `refresh="manual"`.
[Capture engines](capture-engines.md#when-a-capture-updates) says what each engine follows.

A blinking caret can keep a focused field painting. Check idle cost with and without focus.

## Cross-origin content needs CORS to appear in the scene

The scene draws only what the page may read. Anything else is missing from the scene,
with no error ([platform #34](platform/snapdom.md#item-34)).

- Serve a cross-origin image with `Access-Control-Allow-Origin`, and give its `<img>` the
  `crossorigin` attribute.
- Host CSS background images on the page's own origin.
- A cross-origin iframe never appears.
