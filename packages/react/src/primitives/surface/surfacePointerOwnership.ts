// Capture pointer ownership — one transformed source has one coordinate system.
// The key is the parked host: the node that wears the pose is the node whose
// coordinate system two presenters would be fighting over.
// Decision #39 keeps every scene presenter on the relay when a source has
// several interactive poses. Draw coverage, including sampledParts, is separate.
// Page preparation and scene routing also transfer one rig claim synchronously.
//
// A parked root takes real hits only while something takes input from it: a
// ride (a claim) or a presenter that hit-tests the content (`'geometry'`).
// `'content'` leaves the root itself transparent, so only what is inside
// declares its own hits, in CSS, as it would on a 2D page. On 2026-12-08
// (Chrome 159, headless, HTML-in-canvas engine) a trusted click in the
// lifting-pointer fixture landed in the parked copy of a `pointerEvents="none"`
// part while its Surface was in the scene, over a page filling the viewport.
// The /gpu binding parks a `pointerEvents="none"` Surface at `none` too.
import { setParkedHittable } from '@munari/core'

type ParkedPointerMode = 'geometry' | 'content'
interface Parked { readonly element: HTMLElement; readonly modes: Map<symbol, ParkedPointerMode> }
interface Claim { readonly owner: symbol; readonly park: () => void }
const claims = new WeakMap<HTMLElement, Claim>()
const presenters = new WeakMap<HTMLElement, Map<symbol, () => void>>()
const parked = new WeakMap<HTMLElement, Parked>()

function applyParked(host: HTMLElement): void {
  const entry = parked.get(host)
  if (!entry) return
  const modes = [...entry.modes.values()]
  setParkedHittable(entry.element, !modes.includes('content') && (claims.has(host) || modes.includes('geometry')))
}
/** Start a new source's parked root at rest: no presenter, no ride, no hits. */
export function trackParkedPointer(source: { readonly host: HTMLElement; readonly element: HTMLElement }): void {
  parked.set(source.host, { element: source.element, modes: new Map() })
  applyParked(source.host)
}
/** One presenter's input demand on its source's parked root, until the returned release. */
export function holdParkedPointer(host: HTMLElement, mode: ParkedPointerMode): () => void {
  const token = Symbol('presenter')
  parked.get(host)?.modes.set(token, mode)
  applyParked(host)
  return () => {
    parked.get(host)?.modes.delete(token)
    applyParked(host)
  }
}

export function claimSourcePointer(host: HTMLElement, owner: symbol, park: () => void): void {
  const previous = claims.get(host)
  if (previous?.owner === owner) return
  previous?.park()
  claims.set(host, { owner, park })
  applyParked(host)
}
export function releaseSourcePointer(host: HTMLElement | null, owner: symbol): void {
  if (!host || claims.get(host)?.owner !== owner) return
  claims.delete(host)
  applyParked(host)
}
export function registerSourcePointerPresenter(host: HTMLElement, owner: symbol, changed: () => void): () => void {
  let owners = presenters.get(host)
  if (!owners) { owners = new Map(); presenters.set(host, owners) }
  owners.set(owner, changed)
  for (const callback of owners.values()) callback()
  return () => {
    if (owners.get(owner) !== changed) return
    owners.delete(owner)
    for (const callback of owners.values()) callback()
  }
}
export function sourceHasOnePointerPose(host: HTMLElement | null): boolean {
  return host !== null && (presenters.get(host)?.size ?? 0) <= 1
}
