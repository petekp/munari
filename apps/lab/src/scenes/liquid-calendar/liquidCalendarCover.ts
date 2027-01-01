// The cover — a button over each piece of glass, with the meeting's name.
//
// The law: a button has its glass's shape in the same frame, so the name rides on
// the glass and a press lands on what the eye sees. Names are HTML above the
// canvas, so no step of a stretch copies HTML.
import type { BlockShape } from '../../behaviors/glassBlock'
import { QUARTER, type Span } from './liquidCalendarLaw'
import { clock, OPENS } from './liquidCalendarMeetings'
import type { Letters } from './liquidCalendarLetters'
import type { Piece } from './liquidCalendarPieces'
import type { PlanView } from './liquidCalendarView'

export interface Covered {
  readonly piece: Piece
  readonly shape: BlockShape
  readonly span: Span
  readonly isSeen: boolean
}

const quarter = (hours: number) => clock(Math.round(hours / QUARTER) * QUARTER + OPENS)
function mark(node: HTMLElement, key: 'held' | 'state' | 'shows', value: string) {
  if (node.dataset[key] !== value) node.dataset[key] = value
}

export function coverPieces(view: PlanView, covered: readonly Covered[], letters: Letters) {
  for (const { piece, shape, span, isSeen } of covered) {
    const { node, time, block, state } = piece
    if (!node) continue
    const { half, corner, pose } = shape
    const [xx, xy, yy] = pose.stretch
    node.style.width = 2 * half.x + 'px'
    node.style.height = 2 * half.y + 'px'
    node.style.borderRadius = corner + 'px'
    node.style.transform = `translate3d(${pose.x}px,${pose.y}px,0) translate(-50%,-50%) matrix(${xx},${xy},${xy},${yy},0,0)`
    mark(node, 'held', String(block.held))
    // A bead that hides hands the focus to the meeting that covers it.
    if (!isSeen && node === node.ownerDocument.activeElement) covered.find((other) => other.piece.id === piece.coveredBy)?.piece.node?.focus()
    mark(node, 'state', isSeen ? state : 'hidden')
    const hours = quarter(span.top) + '–' + quarter(span.bottom)
    if (time && piece.shownTime !== hours) time.textContent = piece.shownTime = hours
  }
  // Every style is written by now, so the first of these reads lays the page out once for all of them.
  for (const { piece: { node, name, time, state }, shape: { half } } of covered) {
    if (!node || !name || !time) continue
    const shown = letters.lay(name, time, view, 2 * half.x, 2 * half.y)
    mark(node, 'shows', state === 'there' ? shown : 'nothing')
  }
}
