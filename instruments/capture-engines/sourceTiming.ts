// Source timing for the capture-engines page — waiting on a source's paints
// the way the laws in main.ts need: until a condition holds, until no paint
// lands for a quiet window, or until a resize made in motion paints.
//
// The fault that split these out, 2026-12-07: the carried stage waited for
// the quiet window before reading the store, and the 100 ms settle cut it
// exact first, so the stage judged no band (decisions.md #15).
//
// Ownership: this module only waits and reads; main.ts owns the fixtures
// and what each stage reports.

import type { DomPaintReceipt, DomTextureSource } from '@munari/core'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const t0 = performance.now()
  while (!cond()) {
    if (performance.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await sleep(25)
  }
}

/** Settled means: no paint has landed for a full quiet window. Polling a
 *  fixed sleep instead would race the snapDOM engine's owed-capture tail. */
export async function settle(source: DomTextureSource, quietMs = 400): Promise<void> {
  let last = -1
  let since = performance.now()
  const deadline = performance.now() + 10_000
  for (;;) {
    const now = source.paintCount()
    if (now !== last) {
      last = now
      since = performance.now()
    } else if (performance.now() - since >= quietMs) return
    if (performance.now() > deadline) throw new Error('source never went quiet')
    await sleep(50)
  }
}

/**
 * Resize the way a continuous drag does: two steps in one task. The first
 * starts from rest, so the store is cut exact for it; the second lands
 * inside the settle window, so the density band keeps that store
 * (decisions.md #15). `read` runs inside the callback of the first paint
 * that holds the final box, before the settle can cut the store exact. A
 * wait that let the settle run first read an exact store and tested no band
 * at all (2026-12-07).
 */
export function resizeInMotion<T>(
  source: DomTextureSource,
  step: readonly [number, number],
  to: readonly [number, number],
  read: (receipt: DomPaintReceipt) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const unsubscribe = source.subscribePaint((receipt) => {
      if (receipt.paintedSize[0] !== to[0] || receipt.paintedSize[1] !== to[1]) return
      clearTimeout(timeout)
      unsubscribe()
      resolve(read(receipt))
    })
    const timeout = setTimeout(() => {
      unsubscribe()
      reject(new Error(`timed out waiting for a paint at ${to.join('x')}`))
    }, 10_000)
    source.setSize(step[0], step[1])
    source.setSize(to[0], to[1])
  })
}
