// Review notes pointer — one hand's press followed through the window until
// it is let go or lost, for the note drag and the wheel turn alike.
//
// The law: a press ends exactly once, as a release or a cancel, and nothing
// keeps listening after it. A release the page never saw (another tab, a
// window blur, a pointercancel, the page unmounting) cancels; a left button
// let go while another stays down is a release.
//
// The fault (2026-12-15, `.scratch/verify.mjs` on the M2): a release in
// another tab left the note glued to the pointer, a buttonless forwarded
// `pointermove` from the library's hover burst could end a turn, and a
// second finger started a second drag of the same note.
//
// Ownership: this module owns the window listeners; the page owns what a
// move, a release and a cancel mean for its note or its wheel.

import type { Board } from './reviewNotesBoard'

/** Follows one pointer until it is released or lost. `drags` holds every
 *  press in progress so the page can cancel them as it unmounts. Each move
 *  gets the cancel, for a press the page itself gives up. */
export function followPointer(
  pointerId: number,
  drags: Set<() => void>,
  move: (event: PointerEvent, cancel: () => void) => void,
  end: (how: 'release' | 'cancel', event?: PointerEvent) => void,
): void {
  let ended = false
  // The library's own forwarded events are not this hand's.
  const mine = (event: PointerEvent) => event.isTrusted && event.pointerId === pointerId
  const finish = (how: 'release' | 'cancel', event?: PointerEvent) => {
    if (ended) return
    ended = true
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('blur', cancel)
    drags.delete(cancel)
    end(how, event)
  }
  const cancel = () => finish('cancel')
  const onMove = (event: PointerEvent) => {
    if (!mine(event)) return
    if (primaryPressed(event)) return move(event, cancel)
    // The left button came up while another stays down: the browser reports that as a move.
    // Any other buttonless move is a release the page never saw, such as one in another tab.
    finish(event.button === 0 ? 'release' : 'cancel', event)
  }
  const onUp = (event: PointerEvent) => { if (mine(event)) finish('release', event) }
  const onCancel = (event: PointerEvent) => { if (mine(event)) cancel() }
  drags.add(cancel)
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('blur', cancel)
}

function primaryPressed(event: PointerEvent): boolean {
  return (event.buttons & 1) !== 0
}

/** Focuses this frame, so leaving the window mid-drag blurs it. A press whose
 *  default is prevented does not move focus into the shell's iframe on its own. */
export function focusFrame() {
  if (!document.hasFocus()) window.focus()
}

/** Turns the wheel with a drag across the stage; a quick let-go leaves it coasting. */
export function startWheelTurn(event: PointerEvent, board: Board, drags: Set<() => void>) {
  const spin = board.spin
  // One hand turns the wheel at a time; a second finger does not start another turn.
  if (!event.isTrusted || event.button !== 0 || spin.dragging) return
  spin.target = null
  spin.dragging = true
  spin.velocity = 0
  let lastX = event.clientX, lastT = performance.now()
  followPointer(event.pointerId, drags, e => {
    const now = performance.now()
    const d = (e.clientX - lastX) * 0.0065
    spin.angle += d
    const dt = Math.max(1, now - lastT) / 1000
    spin.velocity = spin.velocity * 0.6 + (d / dt) * 0.4
    lastX = e.clientX
    lastT = now
    board.wake?.()
  }, how => {
    spin.dragging = false
    // A cancelled turn, or a hand that stopped before letting go, leaves the wheel still.
    if (how === 'cancel' || performance.now() - lastT > 90) spin.velocity = 0
    board.wake?.()
  })
}

/** Turns the wheel the short way round until the note at `theta` faces the viewer. */
export function turnToFace(board: Board, theta: number) {
  const spin = board.spin
  const facing = -theta
  spin.target = spin.angle + Math.atan2(Math.sin(facing - spin.angle), Math.cos(facing - spin.angle))
  board.wake?.()
}
