# Decisions: presses and touches on Surface content

Rules for a press or a touch that lands on Surface content. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file. The browser behavior described here was measured in headless Chrome 159 in December 2026.

<a id="131"></a>

## #131 — A touch on Surface content keeps that content's `touch-action`

The browser picks a touch's panning and zooming from the element it hit. For a relayed Surface that is the renderer canvas, with `touch-action: auto`, so a drag on a dial that declares `none` scrolled the page.

A relayed touch or pen press reads the content's allowance: the intersection of computed `touch-action` from the pressed element up to the source root, read before the content's own handlers can change it. Both bindings share one non-passive `touchmove` listener for each canvas, which decides once per gesture (`touchAction.ts`, `surfaceTouchAction.ts`). Touch events go to the element hit at contact, so in `pointerMode="surfaces"`, where the canvas is clear at contact, the listener is on the document. Otherwise it is on the canvas. Each finger follows the allowance of its own press:

- It cancels the first move the allowance forbids, and every later one until all fingers lift.
- Where only some pans are allowed, it waits for 4 px of travel, half of Android's touch slop, so a first wobble does not decide.
- Two fingers need `pinch-zoom`.

Such a listener makes the browser ask script before every scroll it covers, wherever on the page the finger is. On an idle page that cost Safari nothing measurable and Chrome 11 ms. While 200 ms tasks ran, Safari began the scroll after up to 406 ms, against 4 ms without the listener (iOS 26.2 Simulator and headless Chrome 159, 27 Dec 2026). A listener added at `pointerdown` came too late for 3 of 3 drags in Safari during such tasks, so it must exist before the finger lands. It exists only while all of this is true:

- The device has a touch screen (`any-pointer: coarse`).
- A 3D control stands on a Surface, or the Surface hears presses in the scene and its content restricts touch: an element in it, or its root, has a computed `touch-action` that forbids a pan or a pinch, or is a slider that hears the relay (`contentTouchLimits.ts`, [slider.md](slider.md#touch)). A Surface with `pointerEvents="none"` hears none.
- What the Surface draws is inside the window, or within a quarter of the window's height of it. The browser reports a scroll late on a busy page, so a card needs the listener a little before it arrives. The quarter is chosen, not measured.

A finger held on relayed content must not select the page's text. The canvas is `user-select: none` from the press to its release, because Safari otherwise selects the text of the card behind it. With HTML-in-canvas the style is not set, since the content lies inside the canvas and would inherit it.

A 3D control on a Surface (#78) allows no pan and no zoom, because a scene object has no CSS to say otherwise. Its finger can land on content lifted over the canvas, so on HTML-in-canvas the listener is on the document while a control is near the window. A card with a control now has the listener on every route, also where its HTML restricts nothing and the browser handles its touches itself. A press on a control that ends without a release sends `onPointerCancel` to the control, then to each object between it and the Surface until one stops it (`surfaceControlPress.ts`). React Three Fiber 9.8.1 never calls that handler. After the cancel the control hears neither the release nor the click the browser sends for that press, and neither does anything behind it (`pressReach.ts`).

Searching the content for a restriction happens when it mounts and after its elements or attributes change, at most four times a second. On an M2 MacBook Pro at Chrome's 4x CPU slowdown the slowest search took 1.6 ms, over the 182 elements of Knobs.

A gesture keeps the listener it began with until its last finger lifts. The page's own `touch-action` does not count. A `none` on `body` still lets a list with its own `overflow` scroll, so a card drawn over such a list needs the listener.

The rule can only take behaviors away from the canvas's own `touch-action`. It has these limits:

- A touch that starts while the page is still flinging cannot be cancelled.
- `double-tap-zoom` is not enforced.
- A scroll container inside the content does not scroll from a touch. The page pans instead, if allowed.
- A restriction that comes from a media query, or from a class outside the content, gives no sign. The next touch press on the content finds it, so one drag can scroll the page first.
- Content in a shadow root or an iframe is not checked.
- A finger that lands on a control while the page still flings scrolls the page. The control then gets its cancel.
- A control in an R3F portal does not keep the page still.
- A pen on a device without a touch screen is not covered.
- A page element removed while the finger that landed on it is down takes its touch events with it, so the browser keeps that gesture.
- Physical touch screens and Firefox are unmeasured.

`gate:lab-interactions` drags a Knobs dial with emulated touch, with the faults `surface-touch-action-ignored` and `surface-touch-blocks-scroll`. `gate:lifting-pointer` drags a control. `touchAction.test.ts` and `surfaceTouchAction.test.ts` check the rule, and `surfaceControls.test.tsx` the cancel. `CanvasPointerGate.test.ts` and `gpuPointerGateTouchAction.test.ts` check that each binding applies it to a touch that landed on the page.

<a id="132"></a>

## #132 — A press on Surface content hears its pointer until release

A press that began on Surface content keeps receiving its pointer's moves and its release wherever the pointer goes, as an element with pointer capture does on the page. On three.js the binding captures the pointer through R3F (`surfacePointerCapture.ts`). On `/gpu` the pointer gate claims it and follows it past the canvas too (`moveHeldPlace` in `gpuSurfaceHit.ts`). A ray that misses the mesh continues on the plane of the last triangle it hit. A held move with no content under it goes to the pressed element, and a release there gives it a `pointerup` with no click. A pressed element that has left the content is cancelled.

Where the browser presses the content itself (decision #39), the content may capture the pointer, and a finger captures it without asking. Where the relay presses it, the renderer canvas needs the pointer, so `guardPointerCapture` gives a capture back. The press decides, so a drag keeps its capture when the Surface lifts, lands or changes route under it.

The browser's own click from such a press stays off the page, however long the press was held and however late the click comes (`pressClick.ts`). A click from any other press, a key or an assistive technology reaches the page.

Limits:

- The `/gpu` canvas gets no real `mousedown`, because its gate stops the presses it claims.
- Content that the relay presses cannot hold the real pointer, so its `hasPointerCapture` stays false.
- Near a tilted plane's horizon, a captured place runs to large coordinates.

`gate:lab-interactions` drags a dial off its slab, with the fault `surface-capture-off`. `surfacePointerCapture.test.ts` and `use1DOF.test.ts` check the rest, and `surfaceDrag.test.ts` checks which captures stay. `gpuPointerGateDrag.test.ts` checks `/gpu`, and that a cancelled press leaves no hover.

<a id="133"></a>

## #133 — A press on Surface content holds the content in place until its click

Chrome sends no click when the pressed element moves in the document before the release. So two steps of a crossing wait for a press on the content to end:

- A lift's early move of focused or selected content into the capture root. `/gpu` does not apply this half.
- The end of a landing, on both bindings. The user goes on seeing the scene, and `onPresentationChange('page')` comes after the release. If the app asks for the scene again during the press, the Surface returns to the scene and the press still clicks.

`surfaceContentPress.ts` tracks the presses. A press ends when the browser's own click reaches the window. A release that makes no click ends it one task later. That later task is not the rule for every press, because Chrome runs input ahead of timers, and fast clicks then kept cards in the scene for seconds. A touch that landed during a scroll waits up to 500 ms for its click. A press whose release never comes ends on a trusted move with no button, a `pointercancel`, a lost window focus or a hidden page.

A Surface that stops hearing the pointer asks its canvas to look again at what is under the mouse, in that frame (`surfacePointerLook.ts`). The canvas then goes clear, so a press right after a landing reaches the page.

Two presses still lose their click: one held through the end of a lift, and one held when the renderer is lost or the canvas unmounts.

`gate:lifting-pointer` checks each case, with the faults `press-moves-content`, `press-ignores-landing`, `press-outlasts-click` and `canvas-outlives-landing`.

<a id="138"></a>

## #138 — A relayed press on a disabled control reaches what a real press reaches

A disabled control and its ancestors hear pointer events, hover events and `wheel`, but no `mousedown`, `mouseup`, `click` or `dblclick`. A control counts as disabled when it matches `:disabled` and is not a `fieldset`. `aria-disabled` does not count, and neither does a control in the first `legend` of a disabled fieldset. The state is read as each event is sent. A press on a disabled control never focuses it, even if it is enabled before the release. A label's click still focuses its control.

Limits:

- On the page, content inside a disabled control does hear those four events. The relay does not send them, because a synthetic event cannot stop below the control, and an ancestor's capture listener would hear it.
- The relay sends a release's events in one step, so a control that React disables from `pointerup` state still gets the click.
- A control disabled during a press keeps `data-active`.

`forwardPress.test.ts` and the `disabled-controls` case of `probe:api-regressions` check this.

<a id="139"></a>

## #139 — A relayed press moves focus when and where a real press does

Focus moves at the same moment, to the same element and with the same events as on the page:

- A mouse or pen sends `mousedown` at contact, and focus moves after its listeners, to the nearest focusable element or nowhere.
- A touch sends `mousedown`, moves focus, then sends `mouseup` and `click`, all after it lifts. A tap leaves its hover on the content, and a finger that slid does not.
- A prevented `mousedown` leaves focus alone. A prevented `pointerdown` also withholds `mousedown` and `mouseup`. Both still click.
- A click on a label focuses its control, after the label's listeners and before the control's click.

A tap that only stops a scroll gets no click from the browser. So for a touch that landed during a scroll, the relay waits for the browser's own click on the canvas (`tapClick.ts`). A scroll counts as over at `scrollend`, or after 300 ms with no scroll event. iOS drops the click when the element under the finger changes at the release, so the canvas stays touchable until the click, or for 150 ms.

On three.js, the canvas still gets the gesture's trusted `mousedown`, whose default action would move focus off the content, so the relay cancels it. That `mousedown` also gives an iframe the keyboard, so the relay calls `window.focus()` when the document lacks focus.

[select.md](select.md) says what a press does to a select, [slider.md](slider.md) what it does to a slider, and #141 what it does to text.

One pointer presses a Surface at a time. Until that press ends, the content hears no other pointer, and a second finger on the Surface presses nothing behind it.

Limits:

- A second finger's press on another Surface sends mouse events and moves focus, unlike on the page.
- Focusable elements come from a selector, so `<video controls>` and SVG elements differ.
- A prevented `pointerdown` does not stop the relay's `mousemove`.
- A touch that moves and lifts on the content it pressed still clicks.
- A tap still clicks when it stops a scroll the relay cannot hear, around an iframe or in a shadow tree.
- A tap during a scroll is lost if the page prevents the canvas's `touchstart` or `touchend`. On iOS it is also lost when a tap on another control follows within about 35 ms.
- A relayed click in a `<FocusScene>` group can still move focus into that group after a prevented `mousedown`.
- iOS 27.3 sends no events for a tap that stops a flick.
- Pens are unmeasured, and so is Firefox except for the select's picker.

`forwardPressFocus.test.ts`, `forwardTap.test.ts` and the `press-focus` case of `probe:api-regressions` check this.
