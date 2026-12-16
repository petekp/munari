import { describe, expect, it } from 'vitest'
import { EDGE_RAMP_MS, EDGE_SCROLL_MAX_PX_S, EDGE_ZONE_MAX_PX, edgeScrollRamp, edgeScrollSpeed } from './flightEdgeScrollLaw'

describe('edge scroll speed', () => {
  it('does not scroll for a hand outside both zones', () => {
    expect(edgeScrollSpeed(422, 0, 844)).toBe(0)
    expect(edgeScrollSpeed(EDGE_ZONE_MAX_PX, 0, 844)).toBe(0)
    expect(edgeScrollSpeed(844 - EDGE_ZONE_MAX_PX, 0, 844)).toBe(0)
  })

  it('scrolls down near the bottom edge and up near the top, faster nearer the edge', () => {
    const near = edgeScrollSpeed(844 - 100, 0, 844)
    const nearer = edgeScrollSpeed(844 - 120 + 60, 0, 844)
    expect(near).toBeGreaterThan(0)
    expect(nearer).toBeGreaterThan(near)
    expect(edgeScrollSpeed(100, 0, 844)).toBeCloseTo(-near, 10)
  })

  it('reaches full speed halfway into the zone and holds it past the edge', () => {
    expect(edgeScrollSpeed(844 - EDGE_ZONE_MAX_PX / 2, 0, 844)).toBe(EDGE_SCROLL_MAX_PX_S)
    expect(edgeScrollSpeed(900, 0, 844)).toBe(EDGE_SCROLL_MAX_PX_S)
    expect(edgeScrollSpeed(-40, 0, 844)).toBe(-EDGE_SCROLL_MAX_PX_S)
  })

  it('sizes the zone to a quarter of a short scroller', () => {
    expect(edgeScrollSpeed(300 - 76, 0, 300)).toBe(0)
    expect(edgeScrollSpeed(300 - 74, 0, 300)).toBeGreaterThan(0)
  })

  it('measures the zone from the scroller, not the window', () => {
    expect(edgeScrollSpeed(844 - 100, 0, 844)).toBe(edgeScrollSpeed(944 - 100, 100, 944))
  })
})

describe('edge scroll ramp', () => {
  it('starts at rest and reaches full speed after the ramp', () => {
    expect(edgeScrollRamp(0)).toBe(0)
    expect(edgeScrollRamp(EDGE_RAMP_MS / 2)).toBeGreaterThan(0)
    expect(edgeScrollRamp(EDGE_RAMP_MS / 2)).toBeLessThan(0.5)
    expect(edgeScrollRamp(EDGE_RAMP_MS)).toBe(1)
    expect(edgeScrollRamp(EDGE_RAMP_MS * 5)).toBe(1)
  })
})
