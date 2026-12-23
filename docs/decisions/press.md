# Decisions: presses and touches on Surface content

Rules for how a press or a touch that lands on Surface content behaves while it is held. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="131"></a>

## #131 — A touch on Surface content keeps that content's touch-action

A relayed touch press gets the `touch-action` of the content it pressed, as the same touch on the page copy would. The browser picks a touch's panning and zooming at contact from the element it hit. For a relayed Surface that element is the renderer canvas, which keeps `touch-action: auto`, so the browser took a drag on a Knobs dial as a page scroll and cancelled it after two moves, though the dial declared `touch-action: none` (emulated iPhone, 15 Dec 2026).

The content's allowance is the intersection of computed `touch-action` from the pressed element up to the source root, read by `touchAllowanceOf` in `packages/react/src/primitives/surface/touchAction.ts`. The law is internal to the package, which holds both bindings. Elements CSS exempts from `touch-action`, non-replaced inline elements and table rows, columns and their groups, add nothing. The three.js binding reads the allowance when its relayed `pointerdown` reaches the source root, before the content's own handlers can restyle it, and records the press for a touch or a pen (`SurfaceMesh.tsx`). `touchMoveAllowed` judges a move against it. Two or more fingers need `pinch-zoom`. Content that allows no pan, or every pan, is decided on the first move. Otherwise one finger waits for 4 px of travel from the press, half of Android's 8 dp touch slop, so a finger's first wobble does not decide the gesture. Then it pans along the axis it travelled further on, and along the diagonal if either axis may. A finger moving down pans up, so it needs `pan-up`. One non-passive `touchmove` listener per renderer canvas (`surfaceTouchAction.ts`) decides once per gesture: it cancels the first move the allowance forbids and every later move until every finger on the canvas lifts. A gesture the browser has already begun to scroll is not taken back. Chrome holds a touch's first move for a non-passive listener and dispatches `pointerdown` before `touchstart`, so the pressed element is known when that move needs a verdict. Measured on an M2 MacBook Pro in headless Chrome 159 with emulated touch, 16 Dec 2026: an uncancelled 200 px swipe on the canvas scrolled the page 259 px and gave one pointermove then a pointercancel. A cancelled first move gave ten pointermoves, a pointerup and no scroll.

The relay can only take behaviors away from the canvas's own `touch-action`, because it acts by cancelling touch events. A press on empty canvas records nothing, so the page still scrolls under it. Content that allows panning, such as a label with `touch-action: auto`, scrolls the page too. These limits hold:

- A touch that begins while the page is still flinging reaches script uncancellable, and the browser keeps that whole gesture.
- `double-tap-zoom` is parsed but not enforced.
- A scroll container inside the content does not scroll from a touch on it, and the page pans instead, if the allowance permits. On the page the browser would scroll the container, which also resets the allowance below it.
- The 4 px wait is not measured on a touch device, and Safari, Firefox and physical touch screens are unmeasured.
- In `pointerMode="surfaces"` a touch goes to the page beneath the canvas, so the canvas listener never hears it.
- The non-passive listener makes Chrome wait for script before it scrolls from a touch on the canvas.
- `/gpu` does not apply the rule yet.

`gate:lab-interactions` checks it in Knobs with emulated touch. A dial drag must reach the dial as at least ten moves and one release, change its value and leave the page still. Swipes on empty canvas and on a dial label must scroll the page. The faults `surface-touch-action-ignored` and `surface-touch-blocks-scroll` fail those cases. `touchAction.test.ts` checks the law, and `surfaceTouchAction.test.ts` checks the listener.

<a id="132"></a>

## #132 — A press on Surface content hears its pointer until release

A press that began on Surface content keeps receiving its pointer's moves and its release wherever the pointer goes, as an element holding pointer capture does on the page. Before this, a Knobs dial dragged off the slab stopped turning at the slab's edge (15 Dec 2026). The canvas had no capture, so R3F stopped delivering moves once the ray left the mesh. The relay also dropped held moves that found no content under them.

The three.js binding captures the pointer through R3F when a relayed press lands on content (`useSurfacePointerCapture` in `surfacePointerCapture.ts`, through `r3fPointerCapture.ts`). R3F hands a captured mesh the press's intersection on every later event, so the binding reads the place from the event's ray (`capturedUv`). A ray that misses the mesh continues on the plane of the last triangle it hit. Where that plane gives no point, the press stays at its newest uv. In `forwardPointer`, a held move with no content under it goes to the pressed element (`forwardHeld`), which stays hovered. A release there reaches the pressed element as `pointerup` with no click, because a click needs the release over the press. A pressed element that has left the content, or no longer accepts the pointer, is cancelled as before. The 1-DOF controls capture the same way (`use1DOF.ts`). Their old guard checked `target instanceof Element`, which is never true of R3F's target, so they never captured.

Measured on an M2 MacBook Pro in headless Chrome 159, 16 Dec 2026: the extra raycast per captured move on the Knobs slab, which has two triangles, took a median 0.8 µs on a hit and 0.1 µs on a miss.

These limits hold:

- Parked content cannot hold the real pointer. `guardPointerCapture` releases a capture it takes, so its `hasPointerCapture` stays false.
- Near the plane's horizon on a tilted Surface, a captured place runs to large coordinates.
- `/gpu` does not capture yet.

`gate:lab-interactions` drags a Knobs dial off the slab with a mouse. The dial must hear at least six of eight moves as its own target off the slab, each further past the edge, then exactly one `pointerup` and no `pointercancel`. The fault `surface-capture-off` fails that case. The conformance case "a press held off the content" (`tests/conformance/pointer/forwardPress.test.ts`) checks the relay's moves and release. `surfacePointerCapture.test.ts` checks the place a captured ray gives, and `use1DOF.test.ts` checks that a control holds its pointer until release or cancel.

<a id="133"></a>

## #133 — A press on Surface content holds a lift's early move and the end of a landing

A press that began on Surface content keeps that content, and the side that hears it, in place until the press ends and its click is dispatched. Two steps of a crossing wait for it.

The first is a lift's early move. While the page copy still shows, a lift moves focused or selected content into the capture root once the scene part is published (`sourceNeedsLiveNode`). A press that spanned that move lost its click, because Chrome sends no click when the pressed element has moved in the document before the release. CI's slow input stretched a click across the move, and `gate:lifting-pointer` failed once on fda8a172 (16 Dec 2026). On an M2 MacBook Pro in headless Chrome 159, clicks held 300 ms lost 4 of 4 clicks at lift offsets inside the move, and 0 of 21 elsewhere. With the hold, 16 of 16 clicks held 300 ms at offsets from 100 to 450 ms reached the page copy.

The second is the end of a landing, on both bindings. The frame that turns `landing` into `page` moves the live content back to the page and gives the page the pointer. A press that spanned that frame lost its click in 58 of 58 trials on the same Mac (21 Dec 2026): 16 of 16 on three.js and 12 of 12 on `/gpu` with HTML-in-canvas capture, and 14 of 14 and 16 of 16 with snapDOM. Presses that did not span it lost 0 of 102. The native route loses the click because the button moved under the press. The relay loses it because the canvas stops hearing before the release. With the hold, 160 of 160 presses in the same sweep counted once, and the page showed 2 to 38 ms after the release.

`watchContentPress` in `packages/react/src/primitives/surface/surfaceContentPress.ts` tracks the presses on the live root for both bindings: trusted ones, and those the relay dispatches from a press on the canvas. The browser's own click ends a press as it reaches the window, so its handlers run before any later frame. For a relayed press that click is the one on the canvas, which follows the relayed one. A release that produces no click ends the press one task later. A touch that landed during a scroll waits up to 500 ms for its click, unless it slid or left its pressed element ([#139](#139)). That task is not the rule for every press, because Chrome runs input ahead of timers. When it was, clicks 1 ms apart on the stress page kept four cards in the scene for up to 15 s with no press down (M2, 21 Dec 2026). The same clicks now land them in 18 to 24 ms, as with no hold. `landingAfterPress` in the same file keeps the crossing in `landing` while a press is down. On three.js the store applies it in `tick`, and on `/gpu` the frame step does (`surfaceTick.ts`).

During a long press on a landing Surface, the user goes on seeing the scene draw the content where the landing left it, and the content goes on answering the press. The canvas keeps drawing frames for that time, and `onPresentationChange('page')` comes after the release. If the app asks for the scene again during the press, the Surface returns to the scene and the press still clicks.

A press that arrives right after the landing's last frame goes to the page. The three.js canvas used to check once a frame whether a Surface under the mouse still heard it, and that check could run before the landing in the same frame. The canvas then took the mouse until the next frame, and a press in between hit it and reached nobody. A script clicked without a pause through 3,000 landings of each build on the hosted runner, in the stress page's three.js pointer section with snapDOM (21 Dec 2026). With neither rule, 17 of 29,252 clicks were lost: 15 this way and 2 to presses that spanned the landing. With both, none of 28,873 was. Now a Surface that stops hearing the pointer calls `recheckCanvasGate` in that frame. `/gpu` already checked after its landings.

These rules end a wait whose release the page never hears: a trusted `pointermove` with no button down, a `pointercancel`, the window losing focus, or the page being hidden. A mouse released outside the window ends it on its next move over the page. Losing the renderer or unmounting the canvas does not wait: the content returns to the page at once, and that press loses its click.

A press held through the end of a lift, when the scene takes the content from the page, still loses its click on both bindings, because the page is releasing and the scene must draw the live content. `/gpu` does not apply the early-move rule.

Measured on the M2 in Chrome 159: the watcher adds about 0.17 µs to each `pointermove` dispatched, and the landing check costs about 7 ns on a frame that would end a landing. Other frames do not run it. The first figure used untrusted events, which skip the button test.

Taps count once too. With emulated touch, 160 of 160 taps across a landing counted once, half of them on an emulated phone. The browser's own click followed the release within 4 ms, before the landing ended. Physical touch screens are unmeasured.

`gate:lifting-pointer` presses the focused button before a lift and holds it until 150 ms after the scene mounts. The click must reach the page copy, the content must not move during the press, and it must move within 100 ms of the release. The fault `press-moves-content` removes that hold, and the case fails with no click heard. The gate also asks for the page as a press lands on a Surface in the scene, on each binding, and holds the press at least three times as long as an unpressed landing took. The page must not show during the press, the click must count once and the landing must then finish. The fault `press-ignores-landing` removes that hold, and both bindings fail. Then it clicks without a pause while the Surface lands, with the page's zero-delay timers run 1 s late. The Surface must land within 5 s and every click must count once. The fault `press-outlasts-click` ends each press on the timer instead of its click, and both bindings fail. Last, it runs the page's frames by hand and clicks after the frame that lands a Surface and before the next one, with the mouse at rest. The click must count once. The fault `canvas-outlives-landing` leaves the check to the next frame, and the three.js click is lost. `gate:stress-page` sends short presses while its cards land.

<a id="138"></a>

## #138 — A relayed press on a disabled control reaches what a real press reaches

Relayed input gives a disabled form control the effect a real pointer has on the same content on the page. Before this, a click in the scene on a disabled button ran click handlers, and a click checked a disabled checkbox, wherever input is relayed, which includes every snapDOM capture.

Chrome's rule, measured with a mouse on an M2 MacBook Pro in headless Chrome 159, 21 Dec 2026:

- Pointer events, `mouseover`, `mouseout`, `mouseenter`, `mouseleave`, `mousemove` and `wheel` reach a disabled control and its ancestors as they reach an enabled one.
- `mousedown`, `mouseup`, `click` and `dblclick` stop below the disabled control. The control and its ancestors hear none of them, in capture or bubble. Elements inside the control still hear them.
- A disabled control is an element that matches `:disabled`, other than a `fieldset`. A control inside a disabled fieldset matches. One in the fieldset's first `legend` does not. `aria-disabled` changes nothing.
- The state counts when each event is sent, so a control disabled during a press hears no `mouseup` or `click`.
- A press focuses at the down, so a press on a disabled control does not focus it, even if it is enabled before the release. A label's click is the exception and focuses its control.

`relay` (`packages/core/src/pointer/relay.ts`) sends no `mousedown`, `mouseup`, `click` or `dblclick` from a disabled control or its content. A select disabled at the down is not advanced at the release. A control disabled during the press loses focus as it does on the page, because the browser drops it. Focus that a click handler moves is left alone.

These limits hold:

- Content inside a disabled control, such as an icon or a link, gets these events on the page and not from the relay. Its native listeners do not hear them, and a link there is not followed. A synthetic event cannot stop below the control: ancestors' capture listeners would hear it, and React's `onClickCapture` is one.
- The relay sends a release's events in one step, so a control that React disables from `pointerup` state is still enabled when the click is sent. The page's behaviour there is unmeasured.
- A control disabled during a press keeps `data-active`.
- Touch, pen, Safari and Firefox are unmeasured.

The conformance cases "a disabled control" (`tests/conformance/pointer/forwardPress.test.ts`) check the relay. The `disabled-controls` case of `probe:api-regressions` presses each control on the page and again in the scene, on snapDOM and HTML-in-canvas, and requires the same listeners to hear the same events.

<a id="139"></a>

## #139 — A relayed press moves focus when and where a real press does

A press the relay delivers moves focus at the same moment, to the same element and with the same events around it as the same press on the page. Before this, the relay focused at the release, ignored `preventDefault`, and left a label's control unfocused.

The page's behaviour, measured with trusted input on an M2 MacBook Pro in headless Chrome 159, 21 Dec 2026:

- A mouse or a pen sends `mousedown` at contact, and focus moves there, after its listeners. It goes to the nearest focusable element, or nowhere, which blurs.
- A touch sends `mousedown`, moves focus, then sends `mouseup` and `click`, all after it lifts.
- A prevented `mousedown` leaves focus where it was. A prevented `pointerdown` also withholds `mousedown` and `mouseup`. Both still click.
- A click on a label focuses its control, after the label's listeners and before the control's click. A disabled button inside the label gets no click, so nothing is focused.
- A select shows its focus ring after a press, as a text field does.

The relay sends all of a touch's mouse events at the release, except when the touch landed during a scroll. The browser gives no click to a tap that only stops a scroll, so the relay then sends the events from the browser's click on the canvas. Before that, a tap that stopped a flick clicked in the scene and not on the page (31 of 32, Linux Chrome 159). `packages/core/src/pointer/tapClick.ts` matches the two by `pointerId`, or by place when iOS gives another id. Scripted events and direct `forwardPointer` calls never wait.

A scroll is running from its first `scroll` event until `scrollend`, in the page or in any scroller inside it. One with no event for 300 ms counts as over.
iOS drops the click when the element under the finger changes at the release, so `CanvasPointerGate` keeps the canvas touchable until it, or for 150 ms. A page control pressed in that time clicks but hears no `pointerdown`.

`forwardPointer` sends the events and `packages/core/src/pointer/pressDefaults.ts` does what the browser does by itself. The renderer canvas still receives the trusted `mousedown` of the same gesture, whose default action would move focus off the content, so the relay cancels it, and any a second mouse button sends, until the next primary pointer goes down. That `mousedown` also gives an iframe the keyboard, so the relay calls `window.focus()` when the document lacks focus. Both bindings take all of this from the kernel. What the press then selects is [#141](caret.md#141). A press also blurs a field at the down, so `packages/core/src/paint/inputWindow.ts` ends a gesture only on the window's own `blur`.

These limits hold:

- A second finger's press sends mouse events and moves focus, unlike on the page.
- The relay's focusable elements are a selector, so `<video controls>`, an SVG element and a few invalid attribute values differ from the page.
- A relayed click in a `<FocusScene>` group can still move focus into that group after a prevented `mousedown`.
- A native `<select>` picker sends a second `pointerup` and `mouseup` on the page. The relay opens no picker.
- A prevented `pointerdown` does not stop the relay's `mousemove` during that press.
- A touch that moves and is released on the content it pressed still clicks and focuses. The page's slop rule is not applied here.
- A tap still clicks when it stops a scroll the relay cannot hear, in the page around an iframe or in a shadow tree.
- On iOS, a tap during a scroll loses its click when a tap on another control follows within about 35 ms (17 of 17, on the page 4 of 16).
- A tap during a scroll is lost if the page prevents the canvas's `touchstart` or `touchend`, or on iOS if an element covers the canvas at the release.
- iOS 27.3 sends no events for a tap that stops a flick (10 of 10).
- Unmeasured: Firefox, Mac Safari, pens.

The conformance cases in `forwardPressFocus.test.ts` and `forwardTap.test.ts` check the rule. The `press-focus` case of `probe:api-regressions` presses each control on the page and again in the scene, by mouse and by emulated touch, on snapDOM and on HTML-in-canvas held to the relay, and requires the same events in the same order, the same focused element and the same focus ring.
