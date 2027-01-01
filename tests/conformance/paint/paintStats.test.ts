// The kernel exports `paintStats` with no window global; where it
// hangs is the consumer's choice.

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { createDomTextureSource, paintStats } from '@munari/core'

interface StubCanvas extends HTMLCanvasElement {
  layoutSubtree: boolean
  onpaint: (() => void) | null
  requestPaint: () => void
}

type StubContext2D = Partial<CanvasRenderingContext2D> & { drawElementImage: Mock }

/** The paint path's whole context vocabulary, controllable per test. */
const ctx: StubContext2D = {
  setTransform: () => {},
  clearRect: () => {},
  drawElementImage: vi.fn(),
}

beforeEach(() => {
  // SAFETY: the three writes below are what MAKE the prototype a StubCanvas.
  // happy-dom ships none of the HTML-in-canvas properties, so this names the shape the
  // harness is about to install rather than one it found.
  const proto = HTMLCanvasElement.prototype as StubCanvas
  proto.layoutSubtree = false
  proto.onpaint = null
  proto.requestPaint = function () {}
  class Ctx2D {
    drawElementImage() {}
  }
  vi.stubGlobal('CanvasRenderingContext2D', Ctx2D)
  ctx.drawElementImage = vi.fn()
  // SAFETY: the paint path calls the three members above and nothing else.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as CanvasRenderingContext2D,
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  // A test that leaks a live source would poison every later `[]`
  // assertion; drain deliberately instead of trusting test order.
  expect(paintStats()).toEqual([])
})

// `live`, because this file counts paints. Every engine now takes a paint it
// was handed only for a reason (captureEngines.test.ts), and a compositor
// callback fired by hand carries none — so an unlived source here would count
// its birth paint and nothing after it, and the ledger would be untestable.
function make(label?: string) {
  if (label) return createDomTextureSource('<div></div>', 100, 50, { live: true, label })
  return createDomTextureSource('<div></div>', 100, 50, { live: true })
}

/** The single live entry — asserting there IS exactly one while narrowing. */
function only() {
  const all = paintStats()
  expect(all).toHaveLength(1)
  return all[0]!
}

/** Fire the compositor's callback by hand — one "paint". */
function paint(s: { canvas: HTMLCanvasElement }) {
  // SAFETY: `beforeEach` puts the HTML-in-canvas properties on the canvas prototype, so
  // every canvas this file makes carries `onpaint`.
  const canvas = s.canvas as StubCanvas
  canvas.onpaint?.()
}

describe('paintStats', () => {
  it('registers every live source under its label and forgets it on dispose — [] is the cleanup proof', () => {
    const a = make('a')
    const b = make('b')
    expect(paintStats().map((s) => s.label).sort()).toEqual(['a', 'b'])

    a.dispose()
    expect(paintStats().map((s) => s.label)).toEqual(['b'])

    b.dispose()
    expect(paintStats()).toEqual([])
  })

  it('returns copies — a mutated snapshot changes nothing', () => {
    const s = make('copy')
    const snap = only()
    snap.paints = 999
    snap.label = 'vandalized'
    expect(only()).toMatchObject({ label: 'copy', paints: 0 })
    s.dispose()
  })

  it('advances paints on each successful paint, agreeing with the source\'s own paintCount', () => {
    const s = make('live')
    paint(s)
    paint(s)
    const entry = only()
    expect(entry.paints).toBe(2)
    expect(entry.errors).toBe(0)
    // One ledger per source: the registry reads the same counter
    // paintCount() reports, so the two views cannot disagree.
    expect(s.paintCount()).toBe(2)
    s.dispose()
  })

  it('records a failing paint as errors + lastError, and painted() stays false', () => {
    const s = make('broken')
    ctx.drawElementImage = vi.fn(() => {
      throw new Error('No cached paint record for element')
    })
    paint(s)
    const entry = only()
    expect(entry.paints).toBe(0)
    expect(entry.errors).toBe(1)
    expect(entry.lastError).toContain('No cached paint record')
    expect(s.painted()).toBe(false)
    s.dispose()
  })

  it('mirrors the live LOD scale, so a stalled tier swap is visible from outside', () => {
    const s = make('lod')
    s.setScale(2)
    expect(only().scale).toBe(2)
    s.dispose()
  })

  it('gives unlabeled sources distinct default labels — entries never shadow each other', () => {
    const a = make()
    const b = make()
    const labels = paintStats().map((s) => s.label)
    expect(labels[0]).not.toBe(labels[1])
    expect(labels.every((l) => l.length > 0)).toBe(true)
    a.dispose()
    b.dispose()
  })
})
