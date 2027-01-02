// Parked hosts — where a host rests between rides, and how it keeps the page's
// own pointer out while it does.
//
// The law: a host at rest takes no real pointer, whatever its content's CSS
// says, and a snapDOM host overlaps no pixel of the page. Anywhere on screen
// that host is a composited layer the page paints over, and Chrome moves the
// page content it overlaps into an overlap layer rasterized on its own. At the
// viewport origin, one text pixel below a held Surface read 130 on the page
// and 131 in the scene copy (gate:handoff-fidelity, 2026-12-06; platform.md
// #43). Content that overflows its Surface by less than this offset still
// reaches no pixel of the viewport, and no layout length comes near Chrome's
// limit of about 33.5 million px.
//
// An html-in-canvas host stays on screen, because a canvas child off the
// viewport never paints. It rests with its back to the reader instead: the
// turn keeps its box, its rects and its capture, and the browser hit-tests no
// hidden back face (platform.md #60). `pointer-events: none` cannot shut it,
// because a descendant that sets `auto` takes hits again. On 2026-12-27 a
// parked button at the top left of the viewport took clicks meant for the
// page, on both bindings (gate:lifting-pointer). A hidden face shuts everything
// inside it, so a host opens together with each parked host around it.
//
// Ownership: the engines park their hosts here. The native rig opens the host
// while it rides (nativeRoute.ts), a select's picker while it stands
// (selectPicker.ts), and the forwarder for each hit test (paintStack.ts).

import { PARKED_HOST_ATTRIBUTE } from './parking'

export function parkAway(host: HTMLElement): void {
  host.style.left = '-100000px'
}

export function parkTurned(host: HTMLElement): void {
  host.style.scale = '1 1 -1'
  host.style.backfaceVisibility = 'hidden'
}

interface Hold {
  readonly host: HTMLElement
  /** The turned hosts it keeps open: `host` and each parked host around it. */
  readonly turned: readonly HTMLElement[]
}

/** The holds that keep faces open now. A ride can start inside another's and outlast it. */
const holds = new Set<Hold>()

function parkedChain(host: HTMLElement): HTMLElement[] {
  const chain: HTMLElement[] = []
  for (let at: HTMLElement | null = host; at; at = at.parentElement?.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`) ?? null) chain.push(at)
  return chain
}

const isFaceHidden = (host: HTMLElement) => host.style.backfaceVisibility === 'hidden'

function showHeldFaces(hosts: readonly HTMLElement[]) {
  for (const at of hosts) {
    const isHeld = [...holds].some((hold) => hold.turned.includes(at))
    if (isHeld === isFaceHidden(at)) at.style.backfaceVisibility = isHeld ? 'visible' : 'hidden'
  }
}

function endHold(hold: Hold) {
  holds.delete(hold)
  showHeldFaces(hold.turned)
}

/** Open `host`'s face, and each parked host's around it, until the returned function runs. */
export function openFaces(host: HTMLElement): () => void {
  const hold = { host, turned: parkedChain(host).filter((at) => at.style.backfaceVisibility !== '') }
  holds.add(hold)
  showHeldFaces(hold.turned)
  return () => endHold(hold)
}

/**
 * Ends every hold taken through `host`, whose source is disposed. The parked
 * hosts around it live on. Nobody calls `setHostPainted(false)` on a disposed
 * source, and a ride or a picker's stand can end later.
 */
export function shutHeldFaces(host: HTMLElement) {
  for (const hold of holds) if (hold.host === host) endHold(hold)
}

/** Whether the browser's hit test can reach `host` where it stands. */
export function isHostOpen(host: HTMLElement): boolean {
  return !Number.parseFloat(host.style.left) && !parkedChain(host).some(isFaceHidden)
}

/** Stand `host` at the viewport origin, open to hits, until the returned function runs. */
export function openHost(host: HTMLElement): () => void {
  const { left } = host.style
  const moveLeft = Boolean(Number.parseFloat(left))
  const shutFaces = openFaces(host)
  if (moveLeft) host.style.left = '0px'
  return () => {
    if (moveLeft) host.style.left = left
    shutFaces()
  }
}
