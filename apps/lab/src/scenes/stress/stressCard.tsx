// Stress card — the retained content every handoff section lifts: a text
// field, a press counter and a solid color block a check reads back from the
// canvas.
//
// The law: a card proves retention through what React and the DOM report,
// not by eye. It records each component instance that mounts, keeps its field's node and value, and
// counts presses, so a section can tell a remount, a lost value or a press
// delivered twice from a correct handoff.
//
// Ownership: sections own when a card lifts and what color it shows; the
// card owns the records.

import { useEffect, useRef, useState } from 'react'
import { drewColor, type CanvasRead } from './stressPixels'

/** Six to a row of the 661 px stage, so the 32 cards of pressure 8 fit in MIN_WINDOW_HEIGHT. */
export const CARD_WIDTH = 100
export const CARD_HEIGHT = 84
/** The color block's center below the card's top edge: 6 px padding plus half its 28 px height (stress.css). */
export const BLOCK_CENTER_Y = 20

/** Two colors far enough apart that a channel read decides which one drew. */
export const CARD_COLORS = {
  before: [214, 48, 48],
  after: [40, 92, 220],
} as const

export type CardColor = keyof typeof CARD_COLORS

export interface CardRecord {
  /**
   * Each component instance that mounted for this card. A remount makes a new
   * instance; React's development double effect reuses the one it has, so the
   * set holds one entry exactly when the card never remounted.
   */
  instances: Set<object>
  presses: number
  field: HTMLInputElement | null
  block: HTMLElement | null
}

export function createCardRecords(count: number): CardRecord[] {
  return Array.from({ length: count }, () => ({ instances: new Set<object>(), presses: 0, field: null, block: null }))
}

export function rgb([r, g, b]: readonly number[]): string {
  return `rgb(${r}, ${g}, ${b})`
}

export function StressCard({ index, color, record }: { index: number; color: CardColor; record: CardRecord }) {
  const field = useRef<HTMLInputElement>(null)
  const block = useRef<HTMLDivElement>(null)
  const [presses, setPresses] = useState(0)
  const [instance] = useState(() => ({}))
  useEffect(() => {
    record.instances.add(instance)
    record.field = field.current
    record.block = block.current
  }, [record, instance])
  return (
    <div className="stress-card" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }} data-stress-card={index}>
      <div ref={block} className="stress-card-block" style={{ background: rgb(CARD_COLORS[color]) }} />
      <input ref={field} className="stress-card-field" aria-label={`Card ${index} note`} name={`note-${index}`} type="text" autoComplete="off" defaultValue="" />
      <button type="button" className="stress-card-button" onClick={() => { record.presses += 1; setPresses((value) => value + 1) }}>
        Pressed {presses}
      </button>
    </div>
  )
}

/** The value a section types into card `index`, distinct per card. */
export function cardNote(index: number): string {
  return `note ${index}`
}

/** Types each card's note the way an input event would, so React sees it. */
export function typeNotes(records: readonly CardRecord[]): void {
  records.forEach((record, index) => {
    const field = record.field
    if (!field) return
    field.value = cardNote(index)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Which cards lost their mount, their field node or their note since `typeNotes`. */
export function retentionFaults(records: readonly CardRecord[], fields: readonly (HTMLInputElement | null)[]): string[] {
  const faults: string[] = []
  records.forEach((record, index) => {
    if (record.instances.size !== 1) faults.push(`card ${index} mounted as ${record.instances.size} instances`)
    if (record.field !== fields[index] || !record.field?.isConnected) faults.push(`card ${index} field node replaced or detached`)
    else if (record.field.value !== cardNote(index)) faults.push(`card ${index} note "${record.field.value}"`)
  })
  return faults
}

/**
 * Which cards' color blocks `read` did not find in `expected`, one per box in
 * card order. `noun` and `missing` are the section's words for a card and for
 * a box it lacks.
 */
export function blockFaults(
  read: CanvasRead, boxes: readonly (DOMRect | null | undefined)[], expected: CardColor, noun = 'card', missing = 'cell',
): string[] {
  const other: CardColor = expected === 'before' ? 'after' : 'before'
  return boxes.flatMap((box, index) => {
    if (!box) return [`${noun} ${index} has no ${missing}`]
    const pixel = read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)
    return drewColor(pixel, CARD_COLORS[expected], CARD_COLORS[other]) ? [] : [`${noun} ${index} drew rgba(${pixel.join(', ')})`]
  })
}

/** Which cards' color blocks are not inside the box `boxOf` gives for them; `outside` words that fault. */
export function landingFaults(
  records: readonly CardRecord[], boxOf: (index: number) => DOMRect | null | undefined, outside = 'content sits outside its cell',
): string[] {
  return records.flatMap((record, index) => {
    const box = boxOf(index)
    const block = record.block?.getBoundingClientRect()
    if (!box || !block || block.width === 0) return [`card ${index} has no page box`]
    const inside = block.left >= box.left - 1 && block.right <= box.right + 1 && block.top >= box.top - 1 && block.bottom <= box.bottom + 1
    return inside ? [] : [`card ${index} ${outside}`]
  })
}
