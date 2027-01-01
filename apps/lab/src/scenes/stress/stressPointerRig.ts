// Stress pointer rig — what the pointer section's checks share: the cards on
// one binding, where to press them, and how long to wait.
//
// Ownership: stressPointer.tsx mounts the cards and fills the rig in.

import type { SurfacePresentation } from '@petepetrash/munari'
import { CARD_WIDTH, type CardRecord } from './stressCard'

export const SETTLE_LIMIT_MS = 15_000
// The card's rows from stress.css: 6 px padding, a 28 px block, a 4 px gap,
// a 20 px field, a 4 px gap, then the 18 px button.
export const FIELD_CENTER_Y = 48
export const BUTTON_CENTER_Y = 71
// Frames after a click for its handler to run and React to commit.
export const SETTLE_FRAMES = 2

export type Binding = 'three' | 'gpu'

export interface Rig {
  readonly binding: Binding
  readonly records: readonly CardRecord[]
  readonly cells: React.RefObject<(HTMLDivElement | null)[]>
  readonly presentations: React.RefObject<(SurfacePresentation | undefined)[]>
  readonly ready: React.RefObject<boolean>
  readonly renderer: React.RefObject<{ render(...args: never[]): void } | null>
  readonly canvasHost: React.RefObject<HTMLDivElement | null>
  readonly bend: React.RefObject<{ moved: boolean }>
  setRequested(inScene: boolean): void
}

export function pointAt(cell: HTMLDivElement | null | undefined, rowY: number): { x: number; y: number } | null {
  const box = cell?.getBoundingClientRect()
  return box ? { x: box.left + CARD_WIDTH / 2, y: box.top + rowY } : null
}

export function allPresent(rig: Rig, value: SurfacePresentation): boolean {
  return Array.from({ length: rig.records.length }, (_, index) => rig.presentations.current[index] === value).every(Boolean)
}
