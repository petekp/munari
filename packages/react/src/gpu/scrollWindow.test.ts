// Scroll window contract — verifies single-screen pass-through, tall-wrapper
// bounding, edge-margin hysteresis, bottom clamping, and horizontal scrolling.

import { describe, expect, it } from 'vitest'
import { DEFAULT_OVERSCAN_PX } from './overscan'
import { computeScrollWindow } from './scrollWindow'

describe('computeScrollWindow', () => {
  it('stays inactive when wrapper fits inside the viewport or overscan is negative', () => {
    const fits = computeScrollWindow({ left: 0, top: 0, width: 1280, height: 800 }, 1280, 800, 320, null)
    expect(fits.state).toEqual({ active: false, x: 0, y: 0, width: 1280, height: 800 })
    expect(fits.changed).toBe(true)

    const disabled = computeScrollWindow(
      { left: 0, top: -500, width: 1280, height: 4200 },
      1280,
      800,
      -1,
      null,
    )
    expect(disabled.state.active).toBe(false)
    expect(disabled.state.height).toBe(4200)
  })

  it('caps a tall scrolling wrapper to viewport + 2 * overscan and holds steady within edge margin', () => {
    const initial = computeScrollWindow(
      { left: 0, top: 0, width: 1280, height: 5400 },
      1280,
      800,
      DEFAULT_OVERSCAN_PX,
      null,
    )
    expect(initial.changed).toBe(true)
    expect(initial.state).toEqual({ active: true, x: 0, y: 0, width: 1280, height: 1440 })

    // Scrolling 420px down leaves 220px of buffer below (> 160px margin), so anchor holds at y=0.
    const withinBuffer = computeScrollWindow(
      { left: 0, top: -420, width: 1280, height: 5400 },
      1280,
      800,
      DEFAULT_OVERSCAN_PX,
      initial.state,
    )
    expect(withinBuffer.changed).toBe(false)
    expect(withinBuffer.state).toBe(initial.state)

    // Scrolling to -500px leaves only 140px (< 160px margin) at bottom edge, triggering re-anchor.
    const crossedEdge = computeScrollWindow(
      { left: 0, top: -500, width: 1280, height: 5400 },
      1280,
      800,
      DEFAULT_OVERSCAN_PX,
      initial.state,
    )
    expect(crossedEdge.changed).toBe(true)
    expect(crossedEdge.state).toEqual({ active: true, x: 0, y: 500 - 320, width: 1280, height: 1440 })
  })

  it('clamps to wrapper bottom and tracks horizontal overflow', () => {
    const bottom = computeScrollWindow(
      { left: -600, top: -4600, width: 3000, height: 5400 },
      1280,
      800,
      320,
      null,
    )
    expect(bottom.state.active).toBe(true)
    expect(bottom.state.width).toBe(1920)
    expect(bottom.state.x).toBe(600 - 320)
    expect(bottom.state.height).toBe(1440)
    expect(bottom.state.y + bottom.state.height).toBe(5400)
  })
})
