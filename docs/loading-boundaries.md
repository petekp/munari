# Know when a scene has loaded

`<Loading>` tells your app when everything inside it is complete, so you can
keep a cover over a scene until it can be shown whole. It is on the root
entry, `@petepetrash/munari`. On `/gpu`, wrap each section in
`<SurfaceReveal>` inside its canvas instead.

## What the boundary waits for

`onLoaded` runs once per mount, from a page animation frame, when every entry
inside the boundary is complete:

- Each `Surface` is shown in the scene or settled on its page presentation.
- Each `SurfaceCanvas` has drawn a frame with every object's pipelines built.
  A `Surface.Prewarm` building ahead is not waited on. A canvas
  draws no object until that object's pipelines are built, so an object can
  appear a frame or more after it mounts.
- Each nested `<Loading>` has loaded, unless it is `independent`.
- Each app wait is done.

```tsx
import { Loading, Surface, SurfaceCanvas, useLoadingWait } from '@petepetrash/munari'

function Model({ ready }: { ready: boolean }) {
  useLoadingWait('model', ready) // holds the boundary while false
  return null
}

<Loading
  onLoaded={() => setCovered(false)}
  late={{ afterMs: 3000, onLate: (report) => console.info(report.entries) }}
>
  <SurfaceCanvas id={canvasId} style={{ position: 'absolute', inset: 0 }} />
  <Surface canvasId={canvasId} inScene>…</Surface>
  <Model ready={modelReady} />
</Loading>
```

A `Surface` with `loading="lazy"` prepares its scene presentation only when
its page copy comes within half a viewport of the viewport. It does not hold
the boundary until then.

## Waits of your own

`useLoadingWait(label, state)` holds the nearest boundary while `state` is
`false`. `true` is done. An `Error` holds the boundary as an error until the
state changes or the component unmounts.

`<LoadingPending label="…" />` holds the boundary for as long as it is
mounted. Use it as a Suspense fallback, whose subtree cannot keep state:

```tsx
<Suspense fallback={<LoadingPending label="model" />}>
  <LazyModel />
</Suspense>
```

## When loading takes too long

Time never finishes a load. Once `late.afterMs` has passed, the boundary calls
`onLate` once and keeps waiting. It counts frame time and visible real time and
uses whichever is larger. A hidden tab adds no time. A slow device still gets
its notice at the stated time. A negative or non-finite `afterMs` sends no
notice.

Use the notice to change course, such as revealing the page presentation or
falling back to native content. `onLoaded` still runs if everything loads
later.

A nested boundary often has a deadline of its own. An outer boundary that is late
waits for each nested boundary that is still loading and has its own `late`.
Each nested boundary calls its `onLate` at its own `afterMs`. Then the outer
boundary calls its own, in a later frame. So an outer reveal never reacts to a
page that an inner fallback is about to change.

### Hold the notice while content's code loads

A nested boundary that has not mounted yet holds nothing. Suppose a Suspense
fallback stands in for content that brings its own `<Loading late>`. The outer
deadline can pass before that content's code arrives, and the outer notice
fires on a page with nothing in it yet.

Pass `holdLate` to the Suspense fallback's wait to prevent this:

```tsx
<Loading late={{ afterMs: 4000, onLate: reveal }} onLoaded={reveal}>
  <Suspense fallback={<LoadingPending label="page code" holdLate />}>
    <LazyPage /> {/* renders its own <Loading late={…}> */}
  </Suspense>
</Loading>
```

While the fallback is mounted, each enclosing boundary's notice waits. After
the fallback unmounts, the notice waits one more frame. That lets the content
that replaces it mount its own boundary from a passive effect. The content's
deadline counts from its own mount. `useLoadingWait(label, state, { holdLate:
true })` holds the same way while `state` is `false`; an `Error` ends the hold.

`holdLate` is off by default. Leave it off for a wait that a late notice
itself ends, such as a page that waits for its effects and falls back to native
content at its own deadline. A hold there would make the notice wait for itself.

A hold has no deadline of its own. Code that never arrives holds the enclosing
notice until the fallback unmounts, for example when an error boundary
replaces it. A held notice costs no frame. The boundary checks again only when
what holds it settles or leaves.

## Read what the boundary is waiting for

`useLoadingStatus()` reads the nearest boundary's entries, and `onLoaded` and
`onLate` receive the same entries in their report. An entry that settled on its
page presentation carries `reason`, the same refusal code as
`useSurfaceStatus().reason`, or null when it was not asked into the scene.
`formatSurfaceStatusReason(reason)` turns a code into an English sentence.

In development, a boundary that has waited 10 s logs what it is waiting for.
