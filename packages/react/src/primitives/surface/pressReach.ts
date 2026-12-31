// Press reach — which scene objects the rest of a press goes to.
//
// The law: a click goes to what its press reached. A Surface stops a press, on its
// content or on a control, so nothing behind it was reached. A control that heard its
// press cancelled hears neither the release nor the click the browser sends later.
//
// The fault: React Three Fiber keeps every object along the ray of a press in
// `initialHits`, and clicks those the ray of the click still finds. A Close button
// that removed its card at the press or at the release therefore clicked the mesh
// behind the card. A control that heard `onPointerCancel` when the window lost focus
// then heard `onPointerUp` and `onClick`. The list also outlived its press: a tap
// on a mesh, then one on the HTML of a card that closed, clicked the mesh again
// (Chrome 159, 2026-12-31).
//
// The list itself stays as R3F wrote it. R3F also sends `onPointerMissed` to every
// object that is not in it, so a shorter list tells the group around a card that a
// press on that card missed it.
//
// The release still goes to what is under the pointer, as on a page: a drag ends on
// the object it is dropped on.
//
// Ownership: sceneHits.ts passes each event's hits through `limitToPress` and runs
// `forgetEarlierPresses`. surfaceControlPress.ts says when a control's press was
// cancelled.

import type { RootState, RootStore } from '@react-three/fiber'
import type { Intersection, Object3D } from 'three'
import { hearsPointer } from './surfaceControls'
import { isSurfaceMesh } from './surfaceOcclusion'

interface Press {
  readonly pointerId: number | null
  readonly timeStamp: number
  /** What the press hit, with the groups around it, up to the Surface that stopped it. */
  readonly reached: ReadonlySet<Object3D>
  /** What stood behind that Surface. */
  readonly passedOver: ReadonlySet<Object3D>
}

interface PressReach {
  /** The last event R3F delivered. R3F sends it again after a frame. */
  delivered: Event | null
  /** The press the next click ends, or null when the canvas heard none. */
  press: Press | null
  /** R3F's list, while an empty one stands in for it during one click. */
  setAside: Object3D[] | null
  /** The controls whose press was cancelled, by its pointer. */
  readonly cancelled: Map<number, ReadonlySet<Object3D>>
}

const CLICKS: ReadonlySet<string> = new Set(['click', 'dblclick', 'contextmenu'])

const reaches = new WeakMap<RootState['internal'], PressReach>()

function reachOf({ internal }: Pick<RootState, 'internal'>): PressReach {
  const existing = reaches.get(internal)
  if (existing) return existing
  const reach: PressReach = { delivered: null, press: null, setAside: null, cancelled: new Map() }
  reaches.set(internal, reach)
  return reach
}

/** Splits what `hits` found by whether a press gets to it before a Surface stops it. */
function splitAtSurface(hits: readonly Intersection[]): Pick<Press, 'reached' | 'passedOver'> {
  const reached = new Set<Object3D>()
  const passedOver = new Set<Object3D>()
  let isStopped = false
  for (const { object } of hits) {
    for (let node: Object3D | null = object; node; node = node.parent) {
      if (!isStopped) reached.add(node)
      else if (!reached.has(node)) passedOver.add(node)
      if (isSurfaceMesh(node)) isStopped = true
    }
  }
  return { reached, passedOver }
}

/** The object that hears a hit on `object` first: itself, or the nearest group around it with a handler. */
function firstToHear(object: Object3D): Object3D | null {
  let node: Object3D | null = object
  while (node && !hearsPointer(node)) node = node.parent
  return node
}

/** The objects from `object` to its Surface that hear the pointer. */
function controlsAbove(object: Object3D): readonly Object3D[] {
  const controls: Object3D[] = []
  for (let node: Object3D | null = object; node && !isSurfaceMesh(node); node = node.parent) if (hearsPointer(node)) controls.push(node)
  return controls
}

/**
 * Did `press` reach what `object` is part of? A control made of several meshes was
 * reached when the press hit any of them, so a slide from one to the next still clicks.
 */
function wasReached(object: Object3D, { reached, passedOver }: Press): boolean {
  const hearer = firstToHear(object)
  return !hearer || !passedOver.has(hearer) || controlsAbove(object).some((control) => reached.has(control))
}

function limitClick(hits: Intersection[], reach: PressReach, internal: RootState['internal']): Intersection[] {
  const { press } = reach
  const clicked = press ? hits.filter(({ object }) => wasReached(object, press)) : []
  if (clicked.length > 0 || hits.length === 0) return clicked
  // With no hits left R3F would tell every object that the click missed it. With
  // hits and an empty list it tells nobody anything.
  reach.setAside = internal.initialHits
  internal.initialHits = []
  return hits
}

function limitRelease(hits: Intersection[], reach: PressReach, pointerId: number): Intersection[] {
  const cancelled = reach.cancelled.get(pointerId)
  if (!cancelled) return hits
  reach.cancelled.delete(pointerId)
  // What stands behind the control was covered by it, and is no nearer to the release.
  const covered = hits.findIndex(({ object }) => controlsAbove(object).some((control) => cancelled.has(control)))
  return covered < 0 ? hits : hits.slice(0, covered)
}

/** Limits the hits of R3F's current event to what its press reached. */
export function limitToPress(hits: Intersection[], state: RootState): Intersection[] {
  const { internal } = state
  const reach = reachOf(state)
  if (reach.setAside) internal.initialHits = reach.setAside
  reach.setAside = null
  const event = internal.lastEvent.current
  if (!event || event === reach.delivered) return hits
  reach.delivered = event
  const pointerId = event instanceof PointerEvent ? event.pointerId : null
  if (event.type === 'pointerdown') {
    const isFirstPointer = event instanceof PointerEvent && event.isPrimary
    if (isFirstPointer) reach.cancelled.clear()
    else if (pointerId !== null) reach.cancelled.delete(pointerId)
    reach.press = { pointerId, timeStamp: event.timeStamp, ...splitAtSurface(hits) }
    return hits
  }
  if (CLICKS.has(event.type)) return limitClick(hits, reach, internal)
  return event.type === 'pointerup' && pointerId !== null ? limitRelease(hits, reach, pointerId) : hits
}

/**
 * Forgets the canvas's last press when the user presses something it does not hear.
 * A copy the canvas heard first carries the time of the press it was made from.
 */
export function forgetEarlierPresses(store: RootStore): () => void {
  const listening = new AbortController()
  window.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted || !event.isPrimary) return
    const reach = reachOf(store.getState())
    if (reach.press?.timeStamp === event.timeStamp) return
    reach.press = null
    reach.cancelled.clear()
  }, { capture: true, signal: listening.signal })
  return () => listening.abort()
}

/** Ends the press of `pointerId` on the control that `object` is part of, which has heard its cancel. */
export function endCancelledPress({ internal, gl }: Pick<RootState, 'internal' | 'gl'>, pointerId: number, object: Object3D): void {
  const controls = controlsAbove(object)
  const reach = reachOf({ internal })
  reach.cancelled.set(pointerId, new Set(controls))
  if (reach.press?.pointerId === pointerId) reach.press = null
  const captures = internal.capturedMap.get(pointerId)
  if (!captures) return
  for (const control of controls) captures.delete(control)
  if (captures.size > 0) return
  internal.capturedMap.delete(pointerId)
  if (gl.domElement.hasPointerCapture(pointerId)) gl.domElement.releasePointerCapture(pointerId)
}
