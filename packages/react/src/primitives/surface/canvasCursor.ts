// Canvas cursor — the renderer canvas wears the cursor of the content under
// the pointer, because the browser shows the cursor of what it hits itself.
//
// The law: read the cursor after the content heard the event. Its hover twins
// and its own handlers may change the cursor in answer. Read with the hit
// test, before the events, a cursor that a hover set showed one move late
// (2027-01-01).
//
// Ownership: both bindings' pointer gates call this. A write happens only when
// the cursor changed, so a still cursor dirties no style.

import { surfaceCursorAt } from '@munari/core'

/** Shows the cursor of `target` on `canvas`, or none when nothing hears the pointer. */
export function showCursorOf(canvas: HTMLCanvasElement, target?: Element | null): void {
  const cursor = target ? surfaceCursorAt(target) : ''
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
}
