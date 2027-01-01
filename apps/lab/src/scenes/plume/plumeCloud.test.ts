import { describe, expect, it } from 'vitest'
import { createPlumePool, GRAIN_CAP, SLOT_CAPACITY, type PlumeRelease } from './plumeCloud'

const grid = { dx: 2, dy: 2, phaseX: 0, phaseY: 0 }
const frame = { width: 400, height: 200 }

function releaseOf(unitId: string, rect: PlumeRelease['rect'], pitch = 3): PlumeRelease {
  return { unitId, releaseAt: 1000, clock: 1, rect, frame, grid, pitch, shift: { x: 0, y: 0 } }
}

describe('plume pool release', () => {
  it('flies a unit with ink and records it released', () => {
    const pool = createPlumePool()
    expect(pool.release(releaseOf('word', { x: 10, y: 10, width: 30, height: 12 }))).toBe('flying')
    expect(pool.releasedAt('word')).toBe(1000)
    expect(pool.flights.map((flight) => [flight.unitId, flight.grains])).toEqual([['word', 40]])
    pool.dispose()
  })

  it('records a unit with no ink released without flying anything', () => {
    const pool = createPlumePool()
    expect(pool.release(releaseOf('space', null))).toBe('no-ink')
    expect(pool.releasedAt('space')).toBe(1000)
    expect(pool.flights).toEqual([])
    pool.dispose()
  })

  it('flies a unit larger than the ring with wider grain spacing', () => {
    const pool = createPlumePool()
    const side = Math.ceil(Math.sqrt(SLOT_CAPACITY)) + 1
    expect(pool.release(releaseOf('huge', { x: 0, y: 0, width: side, height: side }, 1))).toBe('flying')
    const [flight] = pool.flights
    expect(flight?.grains).toBeGreaterThan(0)
    expect(flight?.grains).toBeLessThanOrEqual(GRAIN_CAP)
    pool.dispose()
  })

  it('leaves a unit unreleased while smoke in the air holds its room, and keeps that smoke', () => {
    const pool = createPlumePool()
    const full = { x: 0, y: 0, width: 256, height: 128 }
    const fill = Array.from({ length: SLOT_CAPACITY / GRAIN_CAP }, (_, index) => `w${index}`)
    for (const id of fill) expect(pool.release(releaseOf(id, full, 1))).toBe('flying')
    expect(pool.release(releaseOf('late', full, 1))).toBe('not-placed')
    expect(pool.releasedAt('late')).toBeUndefined()
    expect(pool.flights.map((flight) => flight.unitId)).toEqual(fill)
    pool.dispose()
  })
})
