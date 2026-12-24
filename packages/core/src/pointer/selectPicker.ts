// Select picker — the browser's own list of a `<select>`, opened by a relayed
// press over the select the user sees.
//
// The law: a relayed press never changes a select's value. The browser opens a
// picker at the select's own box, and parked content rests somewhere else, so
// the host stands with the pressed point under the pointer until the picker
// closes. Before this, the relay stepped the value to the next option, and a
// tap on an overlapped card changed a choice nobody made (2026-12-24,
// Chrome 159, decisions.md #139).
//
// The host has to stay for as long as the picker is open. Chrome on macOS and
// Firefox leave an open picker where it is. Chrome on Linux moves it with the
// select, and closes it once a snapDOM host is back off screen (measured
// 2026-12-24, Chrome 158).
//
// Ownership: pressMouse.ts says which press opens a select. The native rig
// ends a stand before it rides the same host (nativeRoute.ts).

import { PARKED_HOST_ATTRIBUTE } from '../paint/parking'

interface ClientPoint {
  readonly x: number
  readonly y: number
}

/** The hosts standing under an open picker, each with what puts it back. */
const standing = new WeakMap<HTMLElement, () => void>()

export function endPickerStand(host: HTMLElement) {
  standing.get(host)?.()
}

// Firefox 135 has showPicker and no `:open`. Its picker stays where it opened
// when the host goes back at once (measured 2026-12-24).
function isOpen(select: HTMLSelectElement): boolean {
  return CSS.supports('selector(:open)') && select.matches(':open')
}

/**
 * The `translate` that moves `host` by (x, y) client px. An ancestor's
 * transform can scale or turn the host's own px, so each axis is measured.
 * Null when that ancestor is flat and no translate moves the host.
 */
function translateBy(host: HTMLElement, x: number, y: number): string | null {
  const cornerAt = (translate: string) => {
    host.style.translate = translate
    return host.getBoundingClientRect()
  }
  const span = 100
  const origin = cornerAt('0px 0px')
  const alongX = cornerAt(`${span}px 0px`)
  const alongY = cornerAt(`0px ${span}px`)
  const ax = (alongX.left - origin.left) / span
  const ay = (alongX.top - origin.top) / span
  const bx = (alongY.left - origin.left) / span
  const by = (alongY.top - origin.top) / span
  const area = ax * by - ay * bx
  if (Math.abs(area) < 1e-9) return null
  return `${(by * x - bx * y) / area}px ${(ax * y - ay * x) / area}px`
}

/** Stand `host` where its client point `from` lands on `to`, until the returned function runs. */
function stand(host: HTMLElement, from: ClientPoint, to: ClientPoint): () => void {
  const pressed = host.getBoundingClientRect()
  endPickerStand(host)
  const { left, translate } = host.style
  const putBack = () => {
    standing.delete(host)
    host.style.left = left
    host.style.translate = translate
  }
  standing.set(host, putBack)
  // The hit test takes a host whose `left` is 0 where it stands (paintStack.ts).
  host.style.left = '0px'
  host.style.translate = '0px 0px'
  const origin = host.getBoundingClientRect()
  const moved = translateBy(host, pressed.left + to.x - from.x - origin.left, pressed.top + to.y - from.y - origin.top)
  host.style.translate = moved ?? translate
  return putBack
}

/** Runs `putBack` once the picker closes or the select leaves the host. */
function putBackOnceClosed(host: HTMLElement, select: HTMLSelectElement, putBack: () => void) {
  const check = () => {
    const isStanding = standing.get(host) === putBack
    if (!isStanding) return
    const isNeeded = isOpen(select) && host.contains(select)
    if (isNeeded) requestAnimationFrame(check)
    else putBack()
  }
  check()
}

/**
 * Open the picker of `select`, whose content was pressed at `pressed` while the
 * user's pointer was at `pointer`. A select that cannot open keeps the focus the
 * press gave it, and its value.
 */
export function openSelectPicker(select: HTMLSelectElement, pressed: ClientPoint, pointer: ClientPoint) {
  // Safari has no showPicker on a select (measured on WebKit 27.2 and iOS 26.2).
  const canOpen = 'showPicker' in select
  if (!canOpen || isOpen(select)) return
  const host = select.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
  const putBack = host && stand(host, pressed, pointer)
  try {
    select.showPicker()
  } catch (error) {
    putBack?.()
    // The browser refuses without a recent press of the user's, and in a cross-origin iframe.
    if (!(error instanceof DOMException)) throw error
    return
  }
  if (host && putBack) putBackOnceClosed(host, select, putBack)
}
