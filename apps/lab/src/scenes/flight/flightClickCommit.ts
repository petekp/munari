// commitOnClick — Flight's delete without a renderer, which commits at the ✕'s
// click instead of its press.
//
// Without a renderer a delete has no crumple to watch and nothing to throw,
// so a pointer's press on the ✕ commits at its click: a press that slides off
// the ✕, or that the browser cancels, deletes nothing (WCAG 2.5.2). A key's
// activation has no press, so it commits at once. A touch's click can come a
// task after its release, so the wait ends TAP_CLICK_WAIT_MS after the release.
// gate:degraded's delete-at-press fault fails without it.

import { TAP_CLICK_WAIT_MS } from './FlightCardBody'
import { crumpleEndOnPage, type GestureFlight } from './flightGestures'

export function commitOnClick(press: { readonly currentTarget: Element } | undefined, commit: () => void): void {
  if (!press) {
    commit()
    return
  }
  const button = press.currentTarget
  let ends: ReturnType<typeof setTimeout> | null = null
  const onClick = () => {
    stop()
    commit()
  }
  const onRelease = (event: PointerEvent) => {
    if (event.type === 'pointercancel') stop()
    else ends ??= setTimeout(stop, TAP_CLICK_WAIT_MS)
  }
  const stop = () => {
    if (ends !== null) clearTimeout(ends)
    button.removeEventListener('click', onClick)
    window.removeEventListener('pointerup', onRelease, true)
    window.removeEventListener('pointercancel', onRelease, true)
  }
  button.addEventListener('click', onClick)
  window.addEventListener('pointerup', onRelease, true)
  window.addEventListener('pointercancel', onRelease, true)
}

/**
 * Ends on the page a crumple the scene can no longer draw (crumpleEndOnPage):
 * a wad is marked deleting, and a press still held on the ✕ of the card in
 * `slot` commits at that ✕'s click.
 */
export function endCrumpleOnPage(flight: GestureFlight & { deleting: boolean }, slot: Element | undefined, commit: () => void): void {
  const end = crumpleEndOnPage(flight)
  const button = slot?.querySelector('.l14-del')
  if (end === 'delete') flight.deleting = true
  else if (end === 'click' && button) commitOnClick({ currentTarget: button }, commit)
}
