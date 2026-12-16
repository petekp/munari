import { describe, expect, it } from 'vitest'
import {
  alignToTexels,
  inkRect,
  pickReleases,
  placeOnShelves,
  placeSpan,
  retiredBefore,
  sameCentredRect,
  type PlacedFlight,
} from './plumePoolLaw'

describe('plume grain ring', () => {
  it('places runs back to back and starts again at zero when a run would cross the end', () => {
    expect(placeSpan(10, 0, 4)).toEqual({ start: 0, end: 4 })
    expect(placeSpan(10, 4, 4)).toEqual({ start: 4, end: 8 })
    expect(placeSpan(10, 8, 4)).toEqual({ start: 0, end: 4 })
    expect(placeSpan(10, 8, 2)).toEqual({ start: 8, end: 10 })
  })

  it('refuses a run larger than the ring or with no grains', () => {
    expect(placeSpan(10, 0, 11)).toBeNull()
    expect(placeSpan(10, 3, 0)).toBeNull()
  })

  it('retires the oldest flights up to the last one the new run overlaps', () => {
    const flights: PlacedFlight[] = [
      { slots: { start: 0, end: 4 }, shelves: null },
      { slots: { start: 4, end: 8 }, shelves: null },
      { slots: { start: 8, end: 10 }, shelves: null },
    ]
    expect(retiredBefore(flights, { start: 0, end: 4 }, null)).toBe(1)
    expect(retiredBefore(flights, { start: 0, end: 5 }, null)).toBe(2)
    expect(retiredBefore(flights, { start: 10, end: 12 }, null)).toBe(0)
  })

  it('retires an older flight than the one it overlaps, never a newer one', () => {
    const flights: PlacedFlight[] = [
      { slots: { start: 6, end: 8 }, shelves: null },
      { slots: { start: 0, end: 3 }, shelves: null },
      { slots: { start: 3, end: 6 }, shelves: null },
    ]
    expect(retiredBefore(flights, { start: 0, end: 2 }, null)).toBe(2)
  })

  it('retires for atlas shelves as well as grain slots', () => {
    const flights: PlacedFlight[] = [
      { slots: { start: 0, end: 4 }, shelves: { start: 0, end: 2 } },
      { slots: { start: 4, end: 8 }, shelves: { start: 2, end: 4 } },
    ]
    expect(retiredBefore(flights, { start: 8, end: 9 }, { start: 3, end: 5 })).toBe(2)
  })
})

describe('plume atlas shelves', () => {
  it('fills the open band left to right, then opens the next band', () => {
    const first = placeOnShelves(null, 8, 100, 40, 2)
    expect(first).toEqual({ x: 0, band: { shelves: { start: 0, end: 2 }, x: 40 } })
    const beside = placeOnShelves(first?.band ?? null, 8, 100, 50, 1)
    expect(beside).toEqual({ x: 40, band: { shelves: { start: 0, end: 2 }, x: 90 } })
    const next = placeOnShelves(beside?.band ?? null, 8, 100, 20, 1)
    expect(next).toEqual({ x: 0, band: { shelves: { start: 2, end: 3 }, x: 20 } })
  })

  it('opens a new band when a taller region cannot sit beside shorter ones', () => {
    const band = { shelves: { start: 0, end: 1 }, x: 10 }
    expect(placeOnShelves(band, 8, 100, 10, 3)).toEqual({ x: 0, band: { shelves: { start: 1, end: 4 }, x: 10 } })
  })

  it('wraps to the first shelf when the ring runs out', () => {
    const band = { shelves: { start: 6, end: 8 }, x: 90 }
    expect(placeOnShelves(band, 8, 100, 20, 2)?.band.shelves).toEqual({ start: 0, end: 2 })
  })
})

describe('plume release picks', () => {
  const units = [
    { id: 'a', releaseAt: 100 },
    { id: 'b', releaseAt: 100 },
    { id: 'c', releaseAt: 100 },
    { id: 'd', releaseAt: 500 },
  ]

  it('releases due units in reading order and never one twice at the same release time', () => {
    const released = new Map([['a', 100]])
    const plan = pickReleases(units, 200, (id) => released.get(id), () => 5, 100, 10)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['b', 'c'])
    expect(plan.more).toBe(false)
  })

  it('releases a unit again once its release time changes', () => {
    const plan = pickReleases(units, 200, (id) => (id === 'a' ? 50 : undefined), () => 5, 100, 10)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['a', 'b', 'c'])
  })

  it('releases each ready unit without waiting for the others', () => {
    const plan = pickReleases(units, 200, () => undefined, (unit) => (unit.id === 'b' ? null : 5), 100, 10)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['a', 'c'])
  })

  it('stops at the grain cap and leaves the rest for a later frame', () => {
    const plan = pickReleases(units, 200, () => undefined, () => 40, 100, 10)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['a', 'b'])
    expect(plan.more).toBe(true)
  })

  it('always releases the first ready unit, even past the grain cap', () => {
    const plan = pickReleases(units, 200, () => undefined, () => 400, 100, 10)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['a'])
    expect(plan.more).toBe(true)
  })

  it('stops at the unit cap', () => {
    const plan = pickReleases(units, 200, () => undefined, () => 1, 100, 2)
    expect(plan.picks.map((pick) => pick.unit.id)).toEqual(['a', 'b'])
    expect(plan.more).toBe(true)
  })
})

describe('plume capture against layout', () => {
  it('matches boxes measured from different corners by their offset from each centre', () => {
    const frame = { width: 400, height: 100 }
    const page = { width: 400, height: 140 }
    const anchor = { x: 10, y: 20, width: 30, height: 18 }
    expect(sameCentredRect(anchor, frame, { x: 10, y: 40, width: 30, height: 18 }, page, 0.5)).toBe(true)
  })

  it('refuses a frame from before a reflow moved the unit', () => {
    const box = { width: 400, height: 100 }
    const anchor = { x: 10, y: 20, width: 30, height: 18 }
    expect(sameCentredRect(anchor, box, { x: 31, y: 20, width: 30, height: 18 }, box, 0.5)).toBe(false)
    expect(sameCentredRect(anchor, box, { x: 10, y: 20, width: 31, height: 18 }, box, 0.5)).toBe(false)
  })
})

describe('plume ink rect', () => {
  const frame = { width: 200, height: 100 }

  it('pads for overhang but stops at the midpoint to a neighbour on the same line', () => {
    const previous = { x: 0, y: 10, width: 40, height: 20 }
    const anchor = { x: 42, y: 10, width: 30, height: 20 }
    expect(inkRect(anchor, previous, undefined, frame, 3)).toEqual({ x: 41, y: 7, width: 34, height: 26 })
  })

  it('pads fully toward a neighbour on another line', () => {
    const next = { x: 0, y: 40, width: 40, height: 20 }
    const anchor = { x: 150, y: 10, width: 30, height: 20 }
    expect(inkRect(anchor, undefined, next, frame, 3)).toEqual({ x: 147, y: 7, width: 36, height: 26 })
  })

  it('clips to the frame, and gives nothing for a unit scrolled out of it', () => {
    expect(inkRect({ x: 10, y: -12, width: 30, height: 20 }, undefined, undefined, frame, 2))
      .toEqual({ x: 8, y: 0, width: 34, height: 10 })
    expect(inkRect({ x: 10, y: -40, width: 30, height: 20 }, undefined, undefined, frame, 2)).toBeNull()
    expect(inkRect({ x: 10, y: 130, width: 30, height: 20 }, undefined, undefined, frame, 2)).toBeNull()
  })
})

describe('plume texel alignment', () => {
  it('widens a span to whole texels of the capture grid', () => {
    expect(alignToTexels(1.2, 3.7, 2, 0)).toEqual({ start: 1, texels: 6 })
    expect(alignToTexels(1.2, 3.7, 2, 0.5)).toEqual({ start: 0.75, texels: 6 })
  })

  it('leaves a span already on texel lines unchanged', () => {
    expect(alignToTexels(1, 4, 2, 0)).toEqual({ start: 1, texels: 6 })
  })
})
