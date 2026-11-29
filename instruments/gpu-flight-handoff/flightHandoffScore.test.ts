import { describe, expect, it } from 'vitest'
import { verifyCrumpleShadow, verifyHandoffSequence } from './flightHandoffScore'

describe('flightHandoffScore', () => {
  it('passes continuous card and shadow handoff and detects deliberate 1-frame faults', () => {
    const clean = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 241.5, shadowStripLuma: 209.5 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210.2 },
    ]
    expect(verifyHandoffSequence(clean, 242, 210).ok).toBe(true)

    const blankFrame = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 216, shadowStripLuma: 210 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(blankFrame, 242, 210).ok).toBe(false)

    const shadowDropout = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 242, shadowStripLuma: 218 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(shadowDropout, 242, 210).ok).toBe(false)

    const shadowSpike = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 242, shadowStripLuma: 196 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(shadowSpike, 242, 210).ok).toBe(false)
  })

  it('passes compact wad crumple shadow and rejects stale or missing crumple shadows', () => {
    expect(verifyCrumpleShadow(215.8, 201, 216).ok).toBe(true)
    expect(verifyCrumpleShadow(195, 201, 216).ok).toBe(false)
    expect(verifyCrumpleShadow(216, 214, 216).ok).toBe(false)
  })
})
