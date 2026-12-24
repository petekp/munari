# Decisions: pointer input where Surfaces overlap

Which of several overlapping Surfaces takes the pointer, on both bindings. Code cites the rule as `decisions.md #145`; the [index](../decisions.md) maps every number to its file.

<a id="145"></a>

## #145 — Where Surfaces overlap, the front one takes the pointer

One Surface takes the hover, the press and the focus at a point, and it is the same one on the relay and the native route (#39). On `/gpu` it is the last draw that passes the depth test there (#33). On three.js it is the nearest Surface whose hit region takes the ray, because R3F delivers to the nearest hit first and the Surface there stops the event. A scene mesh in front of a Surface is #78.

### A covered Surface leaves the native route

Chrome picks among lifted hosts by page order, not by depth. So a covered Surface parks while the pointer is over the overlap, and rides again when it leaves. A press held as the pointer crosses onto the front Surface keeps its route.

On three.js, `surfaceOverlap.ts` asks whether a nearer Surface in the same scene takes the ray, with the 1e-4 tie of #78. A tie parks neither, so two `match-dom` Surfaces, which stand at one distance, keep the page's order. The front Surface's own hit region answers. `pointerEvents="none"`, a hole in `'content'`, a rounded corner, a raycast that declines, an `inert` content root and a hidden Surface all let the pointer through. A Surface whose host stands inside this one's host on the page never covers it. One nested only in the three.js tree does.

Until 24 Dec 2026 the three.js native route skipped other Surfaces. The covered one stayed lifted, and the card later in the DOM took the hover and the press wherever it stood in depth. The README of [`probe:surface-overlap-cost`](../../instruments/surface-overlap-cost/README.md) holds what the question costs a frame.

### A press Chrome aimed at the covered host

Chrome can aim a press at a lifted host before Munari samples the pointer there, as with a tap. If that host belongs to a covered Surface, Munari parks it and relays the gesture to the front one. The relay can focus a text input. Native caret placement and actions that require trusted input depend on Chrome aiming the press at the front Surface's lifted host. A relayed press steps a `<select>` to its next option, because Chrome opens a picker only for a trusted press.

On three.js every Surface riding at that point relays the gesture and then rides again. A touch drag makes no click, so there the next tap ends the relay. After a tap the covered Surface rides again too, because a lifted finger is over nothing.

### A front host under page content

The front Surface's lifted host can stand under a covered one. The host cannot leave a stacking context that its slot makes, such as one from `transform` or `isolation`, so a later slot's content stacks above it. That content includes the covered Surface's parked copy, which keeps `pointer-events: auto` for the relay's own hit test. There the front Surface relays until the pointer leaves it. The armed canvas then takes the pointer, so the covered content gets no `:hover`, press or click.

Both bindings read this from `pageCoversHost.ts`. A page element above the canvas keeps the pointer, and a point the host itself does not reach changes nothing. `/gpu` asks when a mouse or pen moves onto the front Surface without reaching its host, when a route changes under the pointer, and at a press. When the pointer leaves the relaying Surface, `/gpu` steps the routes at once and not on the next draw, because an idle scene draws no frame.

Taking `pointer-events` off the covered content instead would hand the pointer to its slot, and the front Surface would show no hover. It would also hide `pointerEvents="content"` content from the raycast that decides when to restore it.

### Checks

`gpuPointerGateOverlap.test.ts` and `surfaceNativeRouteOverlap.test.ts` check the route, hover, press and page content on each binding. The three.js one also checks both mount orders and what lets the pointer through. The [shared-light overlap diagnostic](../../instruments/shared-light-layout/README.md) checks two actionable `/gpu` Surfaces in both registration orders and both capture engines.
