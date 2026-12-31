// Scene hits — which of React Three Fiber's hits an event reaches.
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
// filter runs after the undrawn hits are gone, whenever the app sets it. Then
// pressReach.ts limits the rest of a press to what the press reached.

import type { EventManager, RootState, RootStore } from '@react-three/fiber'
import type { Object3D } from 'three'
import { forgetEarlierPresses, limitToPress } from './pressReach'
import { isUndrawnChildHit } from './surfaceOcclusion'

type Filter = NonNullable<EventManager<HTMLElement>['filter']>

const appFilters = new WeakMap<Filter, { readonly filter: Filter | undefined }>()

const hasCapture = (state: RootState, object: Object3D) =>
  Array.from(state.internal.capturedMap.values()).some((captures) => captures.has(object))

export function filterSceneHits(store: RootStore): () => void {
  const install = () => {
    const { events: { filter: appFilter }, setEvents } = store.getState()
    if (appFilter && appFilters.has(appFilter)) return
    const filter: Filter = (hits, state) => {
      const drawn = hits.filter((hit) => !isUndrawnChildHit(hit) || hasCapture(state, hit.object))
      return limitToPress(appFilter ? appFilter(drawn, state) : drawn, state)
    }
    appFilters.set(filter, { filter: appFilter })
    setEvents({ filter })
  }
  install()
  const stop = store.subscribe(install)
  const stopForgetting = forgetEarlierPresses(store)
  return () => {
    stop()
    stopForgetting()
    const { events: { filter }, setEvents } = store.getState()
    const kept = filter && appFilters.get(filter)
    if (kept) setEvents({ filter: kept.filter })
  }
}
