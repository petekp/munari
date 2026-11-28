// Conformance check for CPU ink + signed spread/hollow aperture fields.
import { describe, expect, it } from 'vitest'
import { buildRefractionCpuField } from './refractionCpuField'
import { refractionTuning as tune, STAGE_H, STAGE_W } from './refractionTuning'

describe('buildRefractionCpuField', () => {
  it('orders paper, text, and solid figure interior via outward spread minus inward hollow', () => {
    const out = buildRefractionCpuField({
      stageW: STAGE_W,
      stageH: STAGE_H,
      fieldPx: tune.fieldPx,
      spreadPx: tune.spreadPx,
      spreadReachPx: tune.spreadReachPx,
      apertureFloor: tune.apertureFloor,
      apertureCeil: tune.apertureCeil,
      apertureDetail: tune.apertureDetail,
      form: 'square',
    })
    expect(out.inkWidth).toBe(28)
    expect(out.inkHeight).toBe(21)
    expect(out.spreadWidth).toBe(11)
    expect(out.spreadHeight).toBe(8)

    // Sample over figure center (~81% across, ~53% down) vs far paper margin (~96%, ~10%)
    const figCol = Math.floor(0.81 * out.spreadWidth)
    const figRow = Math.floor(0.53 * out.spreadHeight)
    const figSpread = out.spreadHollowRgba[(figRow * out.spreadWidth + figCol) * 4]!
    const figHollow = out.spreadHollowRgba[(figRow * out.spreadWidth + figCol) * 4 + 1]!

    const marginCol = out.spreadWidth - 1
    const marginRow = 0
    const marginSpread = out.spreadHollowRgba[(marginRow * out.spreadWidth + marginCol) * 4]!

    expect(figSpread).toBeGreaterThan(marginSpread)
    expect(figHollow).toBeLessThan(figSpread)
  })
})
