// Surface host children — the components SurfaceCanvas renders from its host's
// registrations: scene presentations inside the Canvas, page sources portaled
// from the page tree, and the pointer gate over Surface meshes.

import { useMemo, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { Object3D } from 'three'
import type { SurfaceHost } from './surfaceHostRegistry'
import { CanvasPointerGate } from '../CanvasPointerGate'

/** The R3F-side rendering of every page-declared scene presentation. */
export function SurfaceInwardPresenters({ host }: { host: SurfaceHost }) {
  const entries = useSyncExternalStore(host.subscribePresenters, host.presenters, host.presenters)
  return (
    <>
      {entries.map((entry) => (
        <group key={entry.key}>{entry.element}</group>
      ))}
    </>
  )
}

/** Keep the shared Canvas transparent to input except over a Surface mesh. */
export function SurfacePointerBridge({ host }: { host: SurfaceHost }) {
  const isTarget = useMemo(
    () => (object: Object3D) => host.objects().includes(object),
    [host],
  )
  return <CanvasPointerGate isTarget={isTarget} />
}

/**
 * The react-dom-side rendering of every Canvas-declared source.
 *
 * The portals are rendered HERE — in the page tree, above the Canvas —
 * rather than from a React root created inside the parked element, and that
 * placement is the whole reason this component exists: a portal keeps the
 * source content in one reconciler, so a provider mounted above
 * `SurfaceCanvas` reaches a `<SceneSurface.HTML>` declared deep in the scene.
 * A second root would not, and every scene would have to re-plumb its
 * theme, store, and router by hand.
 */
export function SurfaceOutwardSources({ host }: { host: SurfaceHost }) {
  const entries = useSyncExternalStore(host.subscribeSources, host.sources, host.sources)
  return (
    <>
      {entries.map((entry) => createPortal(entry.content, entry.container, entry.key))}
    </>
  )
}
