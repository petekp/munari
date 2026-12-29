import { describe, expect, it } from 'vitest'
import { scrollBand } from './scrollBand'

const WINDOW = 664
const OVERSCAN = 320
const viewport = {
  width: 390,
  height: WINDOW + 2 * OVERSCAN,
  shown: { left: 0, right: 390, top: OVERSCAN, bottom: OVERSCAN + WINDOW },
}
const draw = (at: number, top: number) => ({ at, left: 0, top })

describe('scrollBand', () => {
  it.each([1, 12, 40, 60])('covers three more frames of a %i px scroll, and a turn back', (step) => {
    const down = scrollBand(draw(0, 0), draw(16, -step), viewport)
    const up = scrollBand(draw(0, 0), draw(16, step), viewport)
    const ahead = Math.min(OVERSCAN, 3 * step)
    expect(down?.bottom ?? viewport.height).toBeGreaterThanOrEqual(viewport.shown.bottom + ahead)
    expect(down?.top ?? 0).toBeLessThanOrEqual(viewport.shown.top - step)
    expect(up?.top ?? 0).toBeLessThanOrEqual(viewport.shown.top - ahead)
    expect(up?.bottom ?? viewport.height).toBeGreaterThanOrEqual(viewport.shown.bottom + step)
  })

  it('draws less than the whole canvas during a slow scroll', () => {
    const band = scrollBand(draw(0, 0), draw(16, -12), viewport)
    expect(band).not.toBeNull()
    expect((band?.bottom ?? 0) - (band?.top ?? 0)).toBeLessThan(viewport.height * 0.75)
  })

  it('draws the whole canvas when it is still, when no scroll is under way, and outside the window', () => {
    expect(scrollBand(undefined, draw(16, 0), viewport)).toBeNull()
    expect(scrollBand(draw(0, 0), draw(16, 0), viewport)).toBeNull()
    expect(scrollBand(draw(0, 0), draw(400, -12), viewport)).toBeNull()
    expect(scrollBand(draw(0, 0), draw(16, -12), { ...viewport, shown: { left: 0, right: 390, top: 0, bottom: 0 } })).toBeNull()
  })
})
