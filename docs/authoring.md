# Authoring for a Surface

A Surface draws a live DOM subtree. What you write is ordinary
markup — real layout, real focus, real text selection — and almost all
of it needs no special knowledge. This page is the short list of places
where the second renderer is visible, and what each one costs if you
ignore it.

Every rule here is a *measured* platform property, not a style
preference. `docs/platform.md` holds the measurements; this page holds
what to do about them.

## Which engine, and what it adds

The two capture engines differ in what changes they follow, what they paint
and how exactly they match the page.
[Capture engines](capture-engines.md#which-engine-and-what-it-adds) lists each
difference and what it asks of your content.

## The content root declares its own pixel size

An element is rasterized at its **own layout box**. A container whose
children are all `position: fixed` — every portal target, so every
floating layer — has nothing in flow to size it, measures zero, and
draws an empty rectangle with clean paint events and no error.

```html
<div style="width:400px;height:300px">…</div>
```

Measure with `offsetWidth`/`offsetHeight` if you measure at all. Never
`getBoundingClientRect()`: the rect includes any entrance transform and
bakes it into the texture.

## Never animate the content root's own opacity or transform

The root's transform does not enter its captured pixels, even though
restyling that transform can trigger another paint. A compositor-animated
root opacity can leave a stale captured state until an unrelated repaint;
a static `opacity: 0` is captured as transparent. Keep both properties stable
on the root and animate a descendant or the scene mesh instead.

On **descendants** both animate correctly. They cost one paint and one
upload per frame, which is a real budget (see the mutation economy
below), so for whole-panel motion prefer moving the mesh.

`platform.md` items 4 and 20 distinguish compositor animation from static
opacity and transform restyles.

## The content root's outer ink

A root's outline and outer box-shadow paint outside its border box. The
capture pads its store to hold that ink wherever a material draws the pad
([decision #97](decisions/chrome.md#97)). Two kinds of Surface draw it:

- A Surface.Mesh that blends (`alpha="source"`, the default), stays flat and
  cuts no corners. That holds for the default material, a custom material
  and a finish. A finish lights its corner band, so that band differs from
  the page by the lighting.
- A `/gpu` Surface drawn in the scene whose capture carries its rounded
  corners. The default material's plane draws the pad itself. A custom
  material or a finish draws the box, and a second draw lays the pad under
  it through the material's own vertex stage. Either way a bent card bends
  its outline and shadow with it. Outside the box the picture matches the
  page, so a material's shading changes only the box. A custom vertex stage must pass the
  plane's uv at `@location(0)` for the pad to land in place.

There an outset outline or an outer shadow on the root shows in the scene as
on the page, to within one shade.

Every other path draws the box alone
([decision #90](decisions/chrome.md#90)). On these paths the capture holds the
border box and nothing outside it
([platform #9](platform/capture.md#item-9)). An outline or outer shadow on
the root then shows on the page and is missing in the scene, and every
handoff shows the difference. These paths draw no pad:

- A `/gpu` Surface whose material binds a video or shares no vertex stage,
  or one whose rounded root has an element above it that paints inside the
  box. Its `shadow` prop draws the root's outer
  shadow from the computed layers, and nothing draws the outline.
- `useElementCapture`.
- A Surface.Mesh with `alpha="opaque"`.
- A Surface.Mesh that cuts its corners. It cuts them when its radius is
  authored above 0, or when the root is rounded and an element above it
  paints inside the box.
- A material that moves its vertices (`positionNode`).
- A slab or authored geometry.

On these paths, keep the root's ink inside its box:

- Inset a root outline: `outline: 1px solid …; outline-offset: -1px`. In
  development the library warns once for each element on these paths whose
  outline paints outside its box.
- Give the root no outer `box-shadow`, or on `/gpu` pass the `shadow`
  prop, which draws it. The library does not warn about one.

Descendants may carry an outline or a shadow on any path, as long as the ink
stays inside the root's box.

A lifted `/gpu` card keeps its CSS shadow beside the cast shadow that its
`shadow` prop draws. To fade the CSS shadow out as the card rises, pass
`shadow={{ fadeCssShadow: true }}`. On a card that draws the box, this
fades the layers the `shadow` prop draws. On a card that draws its pad, it
captures the shadow and the outline a second time, each on its own, and
keeps the outline ([decision #103](decisions/shadows.md#103)). A custom
material or a finish cuts its corners from the capture with the shadow still
in it, so a trace of the shadow stays in its antialiased corners.

## A Surface adds one element to its parent

An exclusive Surface adds one element where you declare it:
`data-munari-surface` on the root binding and `data-gpu-surface` on `/gpu`.
The page slot, the element `pageClassName` names, is that element's
child, not a child of the element around the Surface. A selector such as
`.window > .page` no longer reaches the slot. Use a descendant combinator,
as in `.window .page`. Styles aimed at the parent's children, such as
`.grid > *` or `:nth-child`, match the Surface's element, and it counts
as one sibling whichever side shows the content
([#127](decisions/surface.md#127)).

While the scene shows the content, the Surface's element is
`visibility: hidden`, and with `layout="reflow"` also
`display: contents`. A border or background you give it hides with it,
and is not in the scene's copy.

## The page slot is a layer

The element a Surface keeps on the page, its page slot, carries
`will-change: transform` in both bindings
([decision #89](decisions/fidelity.md#89)). The layer makes Chrome paint the
slot's text the way the canvas copy paints it. It also changes two layout
rules for everything inside the slot:

- The slot is a stacking context. A descendant's `z-index` orders it only
  among the slot's other content; it cannot lift the descendant above page
  elements outside the slot.
- The slot is the containing block for `position: fixed` descendants. A
  fixed element inside a Surface is placed against the slot's box and moves
  with it, not with the viewport. Render a modal, toast or tooltip meant for
  the viewport through a portal outside the Surface.

An inline slot (`Surface.HTML as="span"`) is an `inline-block`, because
Chrome gives an inline box no layer. The rule is in
`@petepetrash/munari/style.css`. Its content sits in the line as one box
and never wraps across lines.

The slot also carries a `translate` of under one device pixel when the
Surface sits under a transform that translates it by a fraction of one.
The offset puts the layer on the device pixel grid the scene draws on
([decision #113](decisions/fidelity.md#113)). The slot's content can sit up
to half a device pixel from where layout alone puts it. A transform that
rotates, scales or skews gets no offset, and its handoffs are not
pixel-identical.

An `ElementSurface` draws over an element you own, and the library never
writes a layer or an offset to it. Whether the element gets a layer is your
choice. With `will-change: transform` on the element, Chrome on Linux and
Windows paints its text the way the scene's copy paints it, so the text looks
the same before and after the Surface draws it. Without the layer, Chrome
there paints the text with LCD antialiasing, which a canvas copy cannot
reproduce, and the text loses its colour fringes when the Surface draws over
it ([platform #41](platform/capture.md#item-41)). The layer also keeps other
content from changing the element's edges. Chrome draws the page in tiles.
Without the layer, a dashed border, an SVG shape or a border side in another
color can share a tile with the element. On macOS it then changes the
element's antialiased edges on the page but not in the copy
([platform #52](platform/gpu-raster.md#item-52)). Which elements share a
tile depends on the window height and the element's place in the page. The
layer works while the element fits in one of the layer's own tiles. For an
element wider than half the viewport, a tile is about a quarter of the
viewport tall. A Surface's page slot already has the layer. The layer costs
what the
page slot's does: the two layout rules above apply to the element, and each
layer takes memory. An element with a layer keeps its place at a fractional
position, because the copy lays out where the layer paints it
([#123](decisions/element-copy.md#123)).

An exclusive `ElementSurface`, the default, hides its element while the
scene draws the copy. It writes `visibility: hidden` and
`opacity: 0` inline, both `!important`, sets `inert` and
`aria-hidden="true"`, and marks the element `data-munari-held`. The opacity
hides a descendant styled `visibility: visible`, except one in the top layer,
such as an open modal `<dialog>` or a popover. When the Surface lands it
gives back the inline visibility, opacity, inert and aria-hidden the
element had, and keeps any of them your code wrote during the hold. A
`visibility` or `opacity` transition on the element is finished when the
hold starts, so it cannot show the element under the copy. A CSS animation on
the element keeps running under the copy, so the landing shows its current
pose ([#125](decisions/element-copy.md#125)).

The layer costs little on a page with a few Surfaces and grows with their
count. `npm run probe:page-layer-cost` measures it;
[its guide](../instruments/page-layer-cost/README.md) has the numbers.

## Motion in the content is frozen for you

If page content moves on its own — a float, a shimmer, anything
decorative that runs while the user does nothing — the two sides of a
crossing have to agree about where it is at the swap frame.

**The library holds declarative motion for you** (decisions.md #66). While a
canvas has the content, every CSS animation, CSS transition and Web Animation
in the subtree is paused, and on the return it resumes where it stopped, not
where it would have got to. So a self-animating subtree neither steps
backwards at the lift nor jumps forward at the return, and you do not have to
think about it. A `live` source pauses until the scene's first frame and
returns at the scene's last pose.

**What the library cannot hold is a clock it does not own** — a
`requestAnimationFrame` loop writing styles, or a playing `<video>`. Neither
has a timeline the platform exposes. If your content runs its own clock, stop
it on `onFreezeChange(frozen)`, or read `useFreezeSurface()` as React state.
Both turn on the same frames the library pauses its CSS, starting before the
capture. `onPresentationChange` is too late for this: it turns after the
capture, so a clock stopped there runs into the picture. Genie's `scheda`
window is the worked example: its bounce simulation stops on
`useFreezeSurface`. The `/gpu` entry has no freeze signal yet (decisions.md
#67), so a clock in `/gpu` content runs on through the capture.

Nothing waits for motion to finish, and there is no dwell to size
(decisions.md #68). The page lets go as soon as the scene has drawn a capture
taken after the lift, and that capture shows the frozen pose. So do not start
motion because a crossing began, such as easing an amplitude to zero on
`onFreezeChange`: the hold has already paused what was running, and a
transition started after it is not held, so the page and the capture can
disagree about its pose.

There is a second way, for motion that should never stop: **carry it**
(`useCarriedMotion`, decisions.md #30). A carried motion's clock lives
in JS instead of the compositor — the page writes the carrier's
per-frame sample to a style, the mesh reads the same sample, and the
two sides agree in every frame by construction. A carried motion is not
frozen, and it crosses the threshold mid-flight with position and velocity
intact. Carry any motion the scene draws for itself instead of reading it
from the capture: the logo's letters hop on a carrier because each mesh
places itself from its letter's pose. The trade is honest: the motion rides
the main thread, giving up the compositor's immunity to jank, so carrying is
a per-motion declaration. The canvas that reads the sample must keep drawing:
pass `frameloop="always"`, or call `state.invalidate()` from the `useFrame`
that reads it (decisions.md #87).

## No `mask-image` anywhere in a drawn subtree

A mask on **any** descendant of a drawn element blacks out the entire
capture — the panel rasterizes solid black except independently
composited descendants, with clean paint events and no error. Even a
mask computed to a fully opaque no-op gradient does it.

A Surface rendering black-except-a-few-widgets means grep the subtree
for masks first. Utility frameworks reach for masks in ordinary places
(scroll fades are the common one), so neutralize them at the framework
layer rather than per component — `apps/lab/src/shadcn.css` shows the
shape of that.

## Pointer and focus state needs attribute twins

Real hit-testing never reaches a parked subtree, so `Surface` mirrors
pointer state onto elements as `[data-hover]` and `[data-active]`. Any
`:hover` or `:active` rule that should work through a texture has to
match them too. `:focus-visible` needs the opposite adjustment: the
browser's ring verdict is fed only by trusted events, so focus
following a forwarded click reads as keyboard unless your rules exclude
`[data-pointer-focus]`. A `/gpu` Surface shows an unfocused copy for one
frame as it lifts, so a ring must also match `[data-focus-visible]`.

`packages/react/src/style.css` states what the library asks of your
CSS, with the two-line Tailwind form for each. It is short, and it is
the authority.

## `cursor` belongs on the content, not on the canvas

The canvas wears whatever cursor your content computes under the
pointer: on every forwarded move the relay reads the hover target's
computed `cursor` and writes it onto the canvas as an inline style, so a
lifted `cursor: pointer` control still shows a hand.

That inline style beats any rule you wrote for the canvas. Selectors
rooted outside the content do not reach it either — the source host is a
child of the canvas element, so a rule scoped to your page wrapper never
matches the parked subtree at all.

So state the cursor you want inside the captured tree. A scene replacing
the OS pointer with a drawn one needs `cursor: none` on the content root
and its descendants; without it a plain `<button>` in the content
resolves to `default` and the arrow comes back over exactly the elements
the pointer is aimed at.

## WebGPU overlays and layout containers

With `pointerMode="surfaces"`, a `/gpu` `SurfaceCanvas` beside the page
content lets clicks through the gaps between Surfaces. A canvas that wraps
HTML or text keeps ordinary hit-testing, text selection and inherited pointer
settings. Set `style.pointerEvents` for an explicit override.

## Keep forms and their controls together

Both bindings keep a page-to-scene Surface on the page if a control has an
explicit `form` attribute or belongs to a form outside the Surface. Named
radios without a containing form also stay on the page. A warm-up copy could
otherwise change which radio is checked or add a second value to a form
submission.

This complete form can lift with its Surface.

```html
<form>
  <fieldset>
    <legend>Finish</legend>
    <label><input type="radio" name="finish" value="matte" checked> Matte</label>
    <label><input type="radio" name="finish" value="gloss"> Gloss</label>
  </fieldset>
</form>
```

## Window listeners that follow a press need `capture: true`

With `pointerMode="surfaces"`, from a press on a Surface until its release, the
canvas pointer gate stops the browser's `pointermove`, `pointerup` and
`pointercancel` in the document's capture phase and sends R3F an untrusted
copy. A `window` pointer listener that must hear the browser's own events
while the canvas is armed adds itself with `{ capture: true }`
([custom scene content](scene-content.md)).

## Focus and state chrome: paint properties only

`FocusScene` stamps `[data-focus='unit' | 'interior']` and
`[data-engaged]` on a unit's root. Style them with outline, colour and
shadow — never border, padding, or anything else that changes layout. A
layout change relayouts the whole subtree on every focus move, and on a
vacated flight slot a 1.5px border marched the page 2px at every
liftoff.

Same rule for any transient pulse: transition `background-color`, not
size.

## The mutation economy

Uploads are driven by the compositor's own paint signal, so a quiescent
Surface costs nothing — idle sources measure 0 paints/s, and CI gates on
it (`instruments/idle-zero`). The budget is spent by things that paint
*continuously*.

Write feeds that mutate in bursts — one coalesced write per tick — and
then go quiet. A panel that updates twice a second is free between
updates; a panel that animates a descendant every frame is not.

On snapDOM the budget is enforced rather than advisory, in two steps. A
Surface that is not `live` spends nothing on a subtree that changes on its
own: the change is not followed, and only the user's input, a resize, fonts,
images, a transition's ends and `repaint()` reach the rasterizer. A Surface's
`live` does not change that on snapDOM ([decisions #64](decisions.md)). A live
`useElementCapture` follows every change, and a rasterized source then leaves 150 ms of
quiet after each capture before it starts another
([decisions #60](decisions.md)), because a whole-panel raster is tens of
milliseconds of main thread and a subtree mutating every frame would otherwise
take all of it — measured 51.4 fps through a drag against 60.1 fps with the
gap. The gap runs from the END of a capture, so a subtree quiet for longer than
the gap captures at once and only continuous mutation is held back: DOM motion
inside a live capture steps about four times a second rather than the eleven
the raster cost alone allowed. Only the capture a lift asks for skips
it ([decisions #65](decisions.md)).

Two consequences worth authoring around. A CSS transition signals at its two
ends rather than every frame, so it costs a couple of captures instead of a
steady stream — but this engine captures neither the frames between
([platform #22](platform.md)), so use one where only the end state has to be
right, and move motion that must be seen outside the drawn subtree. And the
gap paces input echo too: a keystroke or hover inside a Surface that is already
re-capturing can take up to ~240 ms to appear in the texture, against ~90 ms on
a quiet one.

One honest exception: **a focused field is never idle-zero.** Caret
blink self-paints its source about twice a second. That is correct
behavior, not a leak — but a probe page that holds focus inside a
source can never measure idle.

## Cross-origin content needs CORS to appear in the scene

A Surface's 3D copy draws only what the page is allowed to read. An image,
CSS background or iframe from another origin without CORS is left out of the
capture, while the page still shows it. HTML-in-canvas leaves a transparent
hole there. snapDOM draws a gray placeholder for an image or iframe and nothing
for a background.

- Serve a cross-origin image with `Access-Control-Allow-Origin`, and give its
  `<img>` the `crossorigin` attribute. Both engines then draw it.
- Host CSS backgrounds on the page's origin. HTML-in-canvas leaves out a
  cross-origin background even when the server sends CORS headers.
- A cross-origin iframe never appears in the copy.

Neither engine taints its canvas, so missing content raises no error and no
failed upload (platform.md #34).

## Where the rest lives

- `packages/react/src/style.css` — the CSS contract, both directions
- `docs/platform.md` — the measurements these rules come from
- `docs/focus.md` — focus units, traversal, and directional navigation
- `docs/decisions.md` — why each rule is shaped the way it is
- `docs/paint-generation.md` — keeping texture attachments on one paint generation
- `docs/retained-html.md` — how a Surface keeps its one HTML instance and who
  owns each capture source