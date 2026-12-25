# Decisions: Surface status

Rules for what a Surface reports about its presentation and why. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="117"></a>

## #117 — Both entries report one SurfaceStatus

The root and `/gpu` entries export the same `SurfaceStatus`, `SurfacePresentation` and codes, and build a status through one function (`primitives/surface/surfaceStatus.ts`).

- `supported` is false exactly when `reason` names a refusal: a state the author or the browser has to change. A refused Surface with a page slot stays on the page.
- `waitingFor` names a wait only while a supported Surface asked into the scene still shows its page. A refusal outranks a wait.
- `presentation` is `'scene'` once the scene holds the Surface. Otherwise it is `'page'`, or `null` for a Surface with no page slot. `onPresentationChange` and a `/gpu` frame's `presentation` report the same value.
- Codes are bare strings. `formatSurfaceStatusReason` holds the English.

The root entry checks content at mount. `/gpu` checks it once the Surface is asked into the scene, so its content refusals appear with the request.

`tests/surfaceTypes.tsx` requires the two entries' types to be identical, and `surfaceStatus.test.tsx` runs the same cases on both. `probe:surface-status` checks them in a browser, by hand.

<a id="130"></a>

## #130 — A page reads the browser's refusal of its Surfaces in one place

`useSurfaceBrowserRefusal()`, on both entries, returns a refusal that the visitor's browser causes for any mounted Surface or three.js `SurfaceCanvas`, or `null`. `supportsCapture()` alone is not enough, because the renderer can refuse where capture works.

The codes, in the order they win: `capture-unavailable`, `adapter-unavailable`, `renderer-unavailable`, `software-rendering`, `video-capture-engine`, `video-move-unavailable`. A refusal the author can fix does not count, such as `material-unavailable`. `browserRefusal.ts` classifies every code, so an unclassified new one fails the typecheck.

The hook reads each Surface through the resolver its own status uses, so the two agree. A three.js `SurfaceCanvas` registers too, because a canvas can draw captures with no Surface.

`browserRefusal.test.tsx`, `gate:degraded` with `DEGRADED_RENDERER=1` and `gate:no-gpu` check this, with the faults `browser-refusal-unread` and `canvas-refusal-unregistered`.
