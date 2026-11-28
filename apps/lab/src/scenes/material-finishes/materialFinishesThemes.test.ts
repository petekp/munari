// WCAG contrast verification for all 17 Material Finishes text & control themes.
import { describe, expect, it } from 'vitest'
import { FINISH_ORDER } from './materialFinishesTuning'
import { finishes } from './recipe/finishes'
import { MATERIAL_TEXT_THEMES, resolveMaterialTextTheme } from './materialFinishesThemes'

function srgbToLuminance(hex: string): number {
  const clean = hex.replace(/^#/, '')
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean
  const n = Number.parseInt(full, 16)
  const linear = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear((n >> 16) & 255) + 0.7152 * linear((n >> 8) & 255) + 0.0722 * linear(n & 255)
}

function contrastRatio(hexA: string, hexB: string): number {
  const la = srgbToLuminance(hexA)
  const lb = srgbToLuminance(hexB)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

describe('materialFinishesThemes', () => {
  it('provides accessible ink and crisp solid-button contrast for all 17 finishes', () => {
    for (const item of FINISH_ORDER) {
      const bodyColor = finishes[item.id].color
      expect(bodyColor).toBeTruthy()
      const theme = MATERIAL_TEXT_THEMES[item.id]
      expect(contrastRatio(theme.ink, bodyColor!), `${item.id} ink contrast`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(theme.onSolid, theme.solidBg), `${item.id} solid button contrast`).toBeGreaterThanOrEqual(7)
    }
  })

  it('adapts contrast cleanly when the body color is customized in tweaks', () => {
    const onDark = resolveMaterialTextTheme('foil-holographic', '#101010')
    expect(contrastRatio(onDark.ink, '#101010')).toBeGreaterThanOrEqual(12)
    expect(contrastRatio(onDark.onSolid, onDark.solidBg)).toBeGreaterThanOrEqual(12)

    const onBright = resolveMaterialTextTheme('lacquer-crimson', '#f8f8f8')
    expect(contrastRatio(onBright.ink, '#f8f8f8')).toBeGreaterThanOrEqual(12)
    expect(contrastRatio(onBright.onSolid, onBright.solidBg)).toBeGreaterThanOrEqual(12)
  })
})
