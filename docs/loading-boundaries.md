# Know when a scene has loaded

`<Loading>` tells your app when everything inside it is complete, so you can
keep a cover over a scene until it can be shown whole. It is on the root
entry, `@petepetrash/munari`. On `/gpu`, wrap each section in
`<SurfaceReveal>` inside its canvas instead.

## What the boundary waits for

`onLoaded` runs once per mount, when everything inside the boundary is complete:

- Each `Surface` is shown in the scene or has settled on the page.
- Each `SceneSurface` is drawn.
- Each `SurfaceCanvas` has drawn a frame with every object's pipelines built.
- Each environment from `useBakedEnvironment`, in `/advanced`, is baked.
- Each nested `<Loading>` has loaded, unless it is `independent`.
- Each wait of your own is done.

Content that mounts after `onLoaded` is not counted, so mount it first and cover it.

The boundary does not wait for web fonts. If text must not change font after the reveal,
add a wait of your own.

```tsx
import { Loading, Surface, SurfaceCanvas, useLoadingWait } from '@petepetrash/munari'

function Model({ ready }: { ready: boolean }) {
  useLoadingWait('model', ready) // holds the boundary while false
  return null
}

function Preview({ modelReady, reveal }: { modelReady: boolean, reveal: () => void }) {
  return (
    <Loading onLoaded={reveal} late={{ afterMs: 3000, onLate: report => console.info(report.entries) }}>
      <SurfaceCanvas id="model" pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }} />
      <Surface canvasId="model" inScene><div>Preview</div></Surface>
      <Model ready={modelReady} />
    </Loading>
  )
}
```

Content outside the camera's view never draws, so it holds the boundary. Give such a
`Surface` `loading="lazy"`: it prepares when it comes within half a viewport of the
screen, and does not hold the boundary before that. Wrap a `SceneSurface` in
`<Loading independent>`.

## Waits of your own

`useLoadingWait(label, state)` holds the nearest boundary while `state` is
`false`. `true` is done. An `Error` holds the boundary as an error until the
state changes or the component unmounts.

`<LoadingPending label="…" />` holds the boundary for as long as it is
mounted. Use it as a Suspense fallback, whose subtree cannot keep state:

```tsx
import { Suspense, type ReactNode } from 'react'
import { LoadingPending } from '@petepetrash/munari'

function ModelSlot({ children }: { children: ReactNode }) {
  return <Suspense fallback={<LoadingPending label="model" />}>{children}</Suspense>
}
```

## When loading takes too long

Time never finishes a load. Once `late.afterMs` has passed, the boundary calls
`onLate` once and keeps waiting. Use the notice to show the page or fall back to
native content. `onLoaded` still runs if everything loads later. Time in a hidden tab
does not count.

An outer boundary sends its notice only after each nested boundary that is still
loading and has its own `late` has sent one.

### Hold the notice while content's code loads

Lazy content that brings its own `<Loading late>` holds nothing until its code
arrives, so the outer notice can fire first. Pass `holdLate` to the Suspense
fallback's wait to prevent this:

```tsx
import { Suspense, type ReactNode } from 'react'
import { Loading, LoadingPending } from '@petepetrash/munari'

function PageSlot({ children, reveal }: { children: ReactNode, reveal: () => void }) {
  return (
    <Loading late={{ afterMs: 4000, onLate: reveal }} onLoaded={reveal}>
      <Suspense fallback={<LoadingPending label="page code" holdLate />}>
        {children}
      </Suspense>
    </Loading>
  )
}
```

While the fallback is mounted, each enclosing boundary's notice waits. The content's
own deadline counts from its mount. `useLoadingWait(label, state, { holdLate: true })`
holds the same way while `state` is `false`.

Leave `holdLate` off for a wait that a late notice itself ends, or the notice waits for
itself. Code that never arrives holds the notice until the fallback unmounts, so put an
error boundary around it.

## Read what the boundary is waiting for

`useLoadingStatus()` reads the nearest boundary's entries, and `onLoaded` and
`onLate` receive the same entries in their report. An entry that settled on its
page presentation carries `reason`, the same refusal code as
`useSurfaceStatus().reason`, or null when it was not asked into the scene.
`formatSurfaceStatusReason(reason)` turns a code into an English sentence.

In development, a boundary still waiting after 10 s logs what it is waiting for,
unless it sent a late notice first.
