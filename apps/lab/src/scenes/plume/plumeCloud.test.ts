import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createPlumePool, SLOT_CAPACITY, type PlumeRelease } from './plumeCloud'

const grid = { dx: 2, dy: 2, phaseX: 0, phaseY: 0 }
const frame = { width: 400, height: 200 }

function releaseOf(unitId: string, rect: PlumeRelease['rect'], pitch = 3): PlumeRelease {
  return { unitId, releaseAt: 1000, clock: 1, rect, frame, grid, pitch }
}

describe('plume pool release', () => {
  it('flies a unit with ink and records it released', () => {
    const pool = createPlumePool(THREE.WebGPUCoordinateSystem)
    expect(pool.release(releaseOf('word', { x: 10, y: 10, width: 30, height: 12 }))).toBe('flying')
    expect(pool.releasedAt('word')).toBe(1000)
    expect(pool.flights.map((flight) => [flight.unitId, flight.grains])).toEqual([['word', 40]])
    pool.dispose()
  })

  it('records a unit with no ink released without flying anything', () => {
    const pool = createPlumePool(THREE.WebGPUCoordinateSystem)
    expect(pool.release(releaseOf('space', null))).toBe('no-ink')
    expect(pool.releasedAt('space')).toBe(1000)
    expect(pool.flights).toEqual([])
    pool.dispose()
  })

  it('leaves a unit the ring cannot hold unreleased, so its ink stays shown', () => {
    const pool = createPlumePool(THREE.WebGPUCoordinateSystem)
    const side = Math.ceil(Math.sqrt(SLOT_CAPACITY)) + 1
    expect(pool.release(releaseOf('huge', { x: 0, y: 0, width: side, height: side }, 1))).toBe('not-placed')
    expect(pool.releasedAt('huge')).toBeUndefined()
    expect(pool.flights).toEqual([])
    pool.dispose()
  })
})
