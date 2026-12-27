// Review notes pointer — the drag that turns the banding wheel, and the frame
// focus a drag needs to hear that the window lost its focus.
//
// Ownership: followPress ends each press; the page holds the presses in
// progress and cancels them as it unmounts.

import { followPress, type FollowedPress } from '@petepetrash/munari'
import type { Board } from './reviewNotesBoard'

/** Focuses this frame, so leaving the window mid-drag blurs it. A press whose
 *  default is prevented does not move focus into the shell's iframe on its own. */
export function focusFrame() {
  if (!document.hasFocus()) window.focus()
}

/** A hand still for this long before it lets go has stopped, and throws nothing.
 *  A 60 Hz screen reports a moving hand every 17 ms. */
const STOPPED_MS = 50

/** Turns the wheel with a drag across the stage, so what was pressed stays under
 *  the hand; a quick let-go leaves it coasting. */
export function startWheelTurn(event: PointerEvent, board: Board, drags: Set<FollowedPress>) {
  const spin = board.spin
  // One hand turns the wheel at a time; a second finger does not start another turn.
  if (!event.isTrusted || event.button !== 0 || spin.dragging) return
  spin.target = null
  spin.dragging = true
  spin.velocity = 0
  const turnPerPx = board.turnPerPxAt?.(event.clientX, event.clientY) ?? 0
  let lastX = event.clientX, lastT = event.timeStamp
  const press = followPress(event, {
    move(e) {
      const d = (e.clientX - lastX) * turnPerPx
      spin.angle += d
      const dt = Math.max(1, e.timeStamp - lastT) / 1000
      spin.velocity = spin.velocity * 0.6 + (d / dt) * 0.4
      lastX = e.clientX
      lastT = e.timeStamp
      board.wake?.()
    },
    end(release) {
      drags.delete(press)
      spin.dragging = false
      // A cancelled turn, or a hand that stopped before letting go, leaves the wheel still.
      if (!release || release.timeStamp - lastT > STOPPED_MS) spin.velocity = 0
      board.wake?.()
    },
  })
  drags.add(press)
}

/** Turns the wheel the short way round until the note at `theta` faces the viewer. */
export function turnToFace(board: Board, theta: number) {
  const spin = board.spin
  const facing = -theta
  spin.target = spin.angle + Math.atan2(Math.sin(facing - spin.angle), Math.cos(facing - spin.angle))
  board.wake?.()
}
