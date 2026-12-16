// Review notes thread — the notes of the design review and the card each is
// drawn as, in the thread and on the body alike.
//
// The law: a card is one retained HTML form for the note's whole life, so
// its text, checkbox and caret survive both trips; the card holds no motion.
//
// Ownership: this module owns the thread's content and the card's markup;
// the page owns each note's state and the presenter owns its pose.

import { useId } from 'react'
import * as THREE from 'three'
import { bodyAt, type BodyAnchor } from './reviewNotesLaw'

// The teapot model is 388 units across its belly and the real one is 194 mm.
const PX_PER_MM = 2
const SPOUT_THETA = Math.PI / 2
const LID_HEIGHT = 300

export interface NoteSpec {
  id: string
  author: string
  initials: string
  time: string
  text: string
  placeholder?: string
  mention: string
  pinAt: BodyAnchor | null
  delay: number
}

export const NOTES: readonly NoteSpec[] = [
  {
    id: 'spout', author: 'Mara Ilves', initials: 'MI', time: 'Tue 09:14',
    text: 'Glaze pools where the spout meets the body and drips on the pour. Thin it to 0.3 mm here.',
    mention: '@Tomás Reyes', pinAt: { theta: 0.78, s: 80 }, delay: 0.25,
  },
  {
    id: 'belly', author: 'Tomás Reyes', initials: 'TR', time: 'Tue 11:02',
    text: 'Pinholes across the belly after the glaze firing. Slow the cool through 1,000 °C.',
    mention: '@Mara Ilves', pinAt: { theta: -0.85, s: 112 }, delay: 0.6,
  },
  {
    id: 'draft', author: 'You', initials: 'YO', time: 'now',
    text: '', placeholder: 'Write a note, then drag it onto the teapot by its header.',
    mention: '@Mara Ilves', pinAt: null, delay: 0,
  },
]

export interface NoteState { text: string; resolved: boolean; inScene: boolean; anchor: BodyAnchor | null }

export function bodyReadout(anchor: BodyAnchor): string {
  const fromSpout = Math.round(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(SPOUT_THETA - anchor.theta), Math.cos(SPOUT_THETA - anchor.theta))))
  const below = Math.round((LID_HEIGHT - bodyAt(anchor.s).y) / PX_PER_MM)
  const side = fromSpout >= 0 ? 'left of' : 'right of'
  return `${Math.abs(fromSpout)}° ${side} the spout · ${below} mm below the lid`
}

/** The card of one note. The grip in its header is a button onto the body:
 *  pressing it (Enter, Space or a click) sticks the note, as a drag by the
 *  header does. `canStick` is false while the scene cannot take the note. */
export function NoteCard({ spec, state, canStick, onText, onResolved, onGrab, onPlace, onFocus }: {
  spec: NoteSpec
  state: NoteState
  canStick: boolean
  onText: (text: string) => void
  onResolved: (resolved: boolean) => void
  onGrab: (event: React.PointerEvent) => void
  onPlace: () => void
  onFocus: () => void
}) {
  const textId = useId()
  const whose = spec.author === 'You' ? 'your' : `${spec.author}’s`
  return (
    <article
      className="rn-note"
      data-resolved={state.resolved || undefined}
      data-placed={state.anchor ? true : undefined}
      onFocus={onFocus}
    >
      <header className="rn-note-head" onPointerDown={onGrab}>
        <span className="rn-avatar" aria-hidden>{spec.initials}</span>
        <span className="rn-who">{spec.author}</span>
        <time className="rn-time">{spec.time}</time>
        <button
          type="button"
          className="rn-grip"
          aria-label={`Stick ${whose} note on the teapot`}
          aria-disabled={!canStick || undefined}
          onClick={onPlace}
        >
          <span className="rn-grip-tip" aria-hidden>Enter to stick on teapot</span>
        </button>
      </header>
      <label className="rn-sr" htmlFor={textId}>Note by {spec.author}</label>
      <textarea
        id={textId}
        className="rn-note-text"
        value={state.text}
        placeholder={spec.placeholder}
        rows={3}
        spellCheck={false}
        onChange={event => onText(event.target.value)}
      />
      <footer className="rn-note-foot">
        <span className="rn-mention">{spec.mention}</span>
        <label className="rn-resolve">
          <input type="checkbox" checked={state.resolved} onChange={event => onResolved(event.target.checked)} />
          Resolved
        </label>
      </footer>
    </article>
  )
}
