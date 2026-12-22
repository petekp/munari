// Press count — how many presses in a row a relayed press makes.
//
// The law: the relay counts for itself. `/gpu` gets no real `mousedown`, whose
// `detail` holds the browser's count (decisions.md #132).

const REPEAT_WITHIN_MS = 500
const REPEAT_WITHIN_PX = 5

interface CountedPress {
  readonly root: HTMLElement | null
  readonly count: number
  readonly x: number
  readonly y: number
  readonly time: number
}

let last: CountedPress = { root: null, count: 0, x: 0, y: 0, time: 0 }

/** Counts a primary press made at (x, y) in `root` at `time`: 2 for the second press of a double click. */
export function countPress(root: HTMLElement, x: number, y: number, time: number): number {
  const isSamePlace = last.root === root && Math.hypot(x - last.x, y - last.y) < REPEAT_WITHIN_PX
  const count = isSamePlace && time - last.time < REPEAT_WITHIN_MS ? last.count + 1 : 1
  last = { root, count, x, y, time }
  return count
}
