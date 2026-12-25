# Decisions: pointer input where Surfaces overlap

Which of several overlapping Surfaces takes the pointer, on both bindings. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="145"></a>

## #145 — Where Surfaces overlap, the front one takes the pointer

One Surface takes the hover, the press and the focus at a point, and it is the same one on the relay and on the native route (#39). On `/gpu` it is the last draw that passes the depth test there (#33). On three.js it is the nearest Surface whose hit region takes the ray. #78 covers a scene mesh in front of a Surface.

### A covered Surface leaves the native route

Chrome picks among lifted hosts by page order, not by depth. So a covered Surface parks while the pointer is over the overlap. A press held as the pointer crosses onto the front Surface keeps its route.

On three.js (`surfaceOverlap.ts`), distances within the 1e-4 tie of #78 park neither, so two `match-dom` Surfaces keep the page's order. The front Surface's own hit region answers, so `pointerEvents="none"`, a hole in `'content'`, a rounded corner, a declining raycast, an `inert` root and a hidden Surface let the pointer through. A Surface whose host stands inside this one's host on the page never covers it.

`probe:surface-overlap-cost` measures the cost per frame. Side by side, where no card parks, asking changed main-thread time per frame by 0.04 ms, which is within the noise. Stacked, where 11 of 12 cards park, it saved 0.21 to 0.55 ms (m2, headless Chrome 159, DPR 2, 2026-12-24).

### A press Chrome aimed at the covered host

Chrome can aim a press at a lifted host before Munari samples the pointer there, as with a tap. If that host is covered, Munari parks it and relays the gesture to the front Surface, then lets the covered one ride again. A relayed press places the caret (#141) and opens a select's picker ([select.md](select.md)), but it cannot do what needs trusted input.

### A front host under page content

A lifted host cannot leave a stacking context that its slot makes, so a later slot's content can stack above it. That content includes the covered Surface's parked copy. There the front Surface relays until the pointer leaves it, and the canvas takes the pointer (`pageCoversHost.ts`). When the pointer leaves, `/gpu` updates the routes at once, because an idle scene has no next draw to wait for. A page element above the canvas keeps the pointer.

Taking `pointer-events` off the covered content was rejected. It would hand the pointer to that content's slot, and hide `pointerEvents="content"` content from the raycast that decides when to restore it.

`gpuPointerGateOverlap.test.ts` and `surfaceNativeRouteOverlap.test.ts` check each binding. The [shared-light overlap diagnostic](../../instruments/shared-light-layout/README.md) checks `/gpu` in a browser.
