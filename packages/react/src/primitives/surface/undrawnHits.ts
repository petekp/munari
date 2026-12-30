// Undrawn hits — the hits React Three Fiber finds on the parts of a card that three
// does not draw.
//
// The law: a press goes to what is drawn there (decisions.md #78). R3F raycasts every
// object with a handler, drawn or not. So a control hidden by `visible` heard each
// press that the relay route passed on, and the card's content did not (2026-12-30).
//
// An object that captured the pointer keeps its hits. R3F leaves a captured object out
// of the event when its raycast found it and the filter then dropped it, so a control
// hidden in the middle of a drag would hear neither the moves nor the release.
//
// Ownership: this module holds R3F's one `events.filter` for the canvas. An app's own
// filter runs after it, on the hits that are left, whenever the app sets it.

import type { EventManager, RootState, RootStore } from '@react-three/fiber'
import type { Object3D } from 'three'
import { isUndrawnChildHit } from './surfaceOcclusion'

type Filter = NonNullable<EventManager<HTMLElement>['filter']>

const appFilters = new WeakMap<Filter, { readonly filter: Filter | undefined }>()

const hasCapture = (state: RootState, object: Object3D) =>
  Array.from(state.internal.capturedMap.values()).some((captures) => captures.has(object))

export function dropUndrawnHits(store: RootStore): () => void {
  const install = () => {
    const { events: { filter: appFilter }, setEvents } = store.getState()
    if (appFilter && appFilters.has(appFilter)) return
    const filter: Filter = (hits, state) => {
      const heard = hits.filter((hit) => !isUndrawnChildHit(hit) || hasCapture(state, hit.object))
      return appFilter ? appFilter(heard, state) : heard
    }
    appFilters.set(filter, { filter: appFilter })
    setEvents({ filter })
  }
  install()
  const stop = store.subscribe(install)
  return () => {
    stop()
    const { events: { filter }, setEvents } = store.getState()
    const kept = filter && appFilters.get(filter)
    if (kept) setEvents({ filter: kept.filter })
  }
}
