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

## #133 — A lift does not move pressed Surface content while the page shows

While the page copy still shows, a lift does not move the live content between the page and its capture root during a press that began on that content. The move runs one task after the last such press ends, after the browser has dispatched its click. Ahead of the crossing, a lift moves focused or selected content into the capture root once the scene part is published (`sourceNeedsLiveNode`). A press that spanned that move lost its click, because Chrome sends no click when the press and the release land in different places in the document. CI's slow input stretched a click across the move, and `gate:lifting-pointer` failed once on fda8a172 (16 Dec 2026). On an M2 MacBook Pro in headless Chrome 159, clicks held 300 ms lost 4 of 4 clicks at lift offsets inside the move, and 0 of 21 elsewhere. With the hold, 16 of 16 clicks held 300 ms at offsets from 100 to 450 ms reached the page copy.

`watchContentPress` in `packages/react/src/primitives/surface/surfaceContentPress.ts` tracks trusted presses whose target is inside the live root. A `pointerup` or `pointercancel` ends a press. So do a `pointermove` with no button down, the window losing focus and the page being hidden. A relayed press is untrusted, dispatches its own click and does not hold the move. `Surface.HTML` skips the move while a press is down (`Surface.tsx`), and the watcher calls it again after the release.

A lift waits at most as long as the press lasts. On the M2 the move followed the release by 2 to 21 ms in 10 runs. The crossing itself is not held, because the page is releasing and the scene must draw the live content. A press held through the crossing still loses its click. The handler costs about 4 ns per `pointermove` in Node, which leaves out DOM dispatch, and adds no per-frame work.

`/gpu` does not apply the rule. Its landing moves the live node back with no press check (`surfaceDomHold.ts`), so a native press across a landing is unchecked.

`gate:lifting-pointer` presses the focused button before a lift and holds it until 150 ms after the scene mounts. The click must reach the page copy, the content must not move during the press, and it must move within 100 ms of the release. The fault `press-moves-content` removes the hold, and that case fails with no click heard.
