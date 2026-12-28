// Material-matched text and control palettes for the Material Finishes demo —
// keeps labels, body copy, inputs, and buttons high-contrast and tonally aligned
// across every preset (including bright foils and mid-tone ceramics/rubbers).

import type { CSSProperties } from 'react'
import { luminance } from '../style/styleContrastLaw'
import type { FinishId } from './materialFinishesTuning'
import { finishes } from './recipe/finishes'

export interface MaterialTextTheme {
  readonly ink: string
  readonly quiet: string
  readonly solidBg: string
  readonly onSolid: string
  readonly border: string
  readonly inputBg: string
  readonly textShadow: string
  readonly titleTracking: string
  readonly labelTracking: string
}

export const MATERIAL_TEXT_THEMES = {
  'lacquer-crimson': {
    ink: '#fff6ef',
    quiet: 'rgba(255, 240, 232, 0.80)',
    solidBg: '#fff6ef',
    onSolid: '#6e0b1a',
    border: 'rgba(255, 236, 226, 0.44)',
    inputBg: 'rgba(255, 246, 239, 0.08)',
    textShadow: 'none',
    titleTracking: '-0.025em',
    labelTracking: '0.07em',
  },
  'lacquer-black': {
    ink: '#f7f5f2',
    quiet: 'rgba(240, 236, 232, 0.78)',
    solidBg: '#f7f5f2',
    onSolid: '#0b0b0b',
    border: 'rgba(247, 245, 242, 0.38)',
    inputBg: 'rgba(255, 255, 255, 0.07)',
    textShadow: 'none',
    titleTracking: '-0.025em',
    labelTracking: '0.07em',
  },
  'polymer-charcoal': {
    ink: '#f4f6f8',
    quiet: 'rgba(228, 234, 240, 0.78)',
    solidBg: '#f4f6f8',
    onSolid: '#1e2126',
    border: 'rgba(232, 237, 242, 0.36)',
    inputBg: 'rgba(255, 255, 255, 0.07)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'aluminum-blue': {
    ink: '#0b1626',
    quiet: '#182c47',
    solidBg: '#0d1c33',
    onSolid: '#e6f0fc',
    border: 'rgba(11, 22, 38, 0.42)',
    inputBg: 'rgba(255, 255, 255, 0.22)',
    textShadow: '0 1px 0 rgba(255, 255, 255, 0.28)',
    titleTracking: '-0.015em',
    labelTracking: '0.08em',
  },
  'titanium-brushed': {
    ink: '#14120f',
    quiet: '#2e2a25',
    solidBg: '#1b1815',
    onSolid: '#f3f0ec',
    border: 'rgba(20, 18, 15, 0.42)',
    inputBg: 'rgba(255, 255, 255, 0.22)',
    textShadow: '0 1px 0 rgba(255, 255, 255, 0.28)',
    titleTracking: '-0.015em',
    labelTracking: '0.08em',
  },
  'velvet-midnight': {
    ink: '#eef1ff',
    quiet: 'rgba(218, 225, 255, 0.80)',
    solidBg: '#dfe6ff',
    onSolid: '#111633',
    border: 'rgba(210, 220, 255, 0.38)',
    inputBg: 'rgba(223, 230, 255, 0.08)',
    textShadow: '0 1px 2px rgba(6, 8, 24, 0.45)',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'ceramic-celadon': {
    ink: '#0e2418',
    quiet: '#1c3d2b',
    solidBg: '#112b1d',
    onSolid: '#eaf4ed',
    border: 'rgba(14, 36, 24, 0.40)',
    inputBg: 'rgba(255, 255, 255, 0.24)',
    textShadow: '0 1px 0 rgba(236, 246, 239, 0.35)',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'foil-holographic': {
    ink: '#101218',
    quiet: '#282d38',
    solidBg: '#101218',
    onSolid: '#f6f8fb',
    border: 'rgba(16, 18, 24, 0.46)',
    inputBg: 'rgba(255, 255, 255, 0.48)',
    textShadow: '0 1px 0 rgba(255, 255, 255, 0.55)',
    titleTracking: '-0.015em',
    labelTracking: '0.08em',
  },
  'foil-oil-slick': {
    ink: '#f8f9fc',
    quiet: 'rgba(236, 240, 250, 0.82)',
    solidBg: '#f4f6fb',
    onSolid: '#1b1e26',
    border: 'rgba(240, 244, 255, 0.42)',
    inputBg: 'rgba(10, 12, 18, 0.34)',
    textShadow: '0 1px 2px rgba(0, 0, 0, 0.35)',
    titleTracking: '-0.015em',
    labelTracking: '0.07em',
  },
  'foil-crumpled': {
    ink: '#0e1116',
    quiet: '#242933',
    solidBg: '#0e1116',
    onSolid: '#f4f6f9',
    border: 'rgba(14, 17, 22, 0.48)',
    inputBg: 'rgba(255, 255, 255, 0.50)',
    textShadow: '0 1px 0 rgba(255, 255, 255, 0.60)',
    titleTracking: '-0.015em',
    labelTracking: '0.08em',
  },
  'paper-office': {
    ink: '#161614',
    quiet: '#474742',
    solidBg: '#161614',
    onSolid: '#f7f7f4',
    border: 'rgba(22, 22, 20, 0.32)',
    inputBg: 'rgba(22, 22, 20, 0.05)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'paper-kraft': {
    ink: '#221509',
    quiet: '#3d2612',
    solidBg: '#26170a',
    onSolid: '#f4e5d1',
    border: 'rgba(34, 21, 9, 0.42)',
    inputBg: 'rgba(255, 246, 232, 0.18)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'paper-cold-press': {
    ink: '#231c14',
    quiet: '#504436',
    solidBg: '#261e15',
    onSolid: '#f6efe0',
    border: 'rgba(35, 28, 20, 0.34)',
    inputBg: 'rgba(35, 28, 20, 0.05)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'rubber-black': {
    ink: '#f2f3f5',
    quiet: 'rgba(226, 229, 234, 0.76)',
    solidBg: '#eceef2',
    onSolid: '#1c1d20',
    border: 'rgba(232, 235, 240, 0.34)',
    inputBg: 'rgba(255, 255, 255, 0.06)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.07em',
  },
  'rubber-grip': {
    ink: '#140a04',
    quiet: '#2e1709',
    solidBg: '#140a04',
    onSolid: '#ffe8dc',
    border: 'rgba(20, 10, 4, 0.48)',
    inputBg: 'rgba(255, 240, 230, 0.18)',
    textShadow: 'none',
    titleTracking: '-0.015em',
    labelTracking: '0.07em',
  },
  'rubber-silicone': {
    ink: '#0f2118',
    quiet: '#1f3b2d',
    solidBg: '#12281d',
    onSolid: '#e7f2eb',
    border: 'rgba(15, 33, 24, 0.42)',
    inputBg: 'rgba(255, 255, 255, 0.22)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'wax-candle': {
    ink: '#291d11',
    quiet: '#54402b',
    solidBg: '#2e2114',
    onSolid: '#f8f1e2',
    border: 'rgba(41, 29, 17, 0.36)',
    inputBg: 'rgba(255, 252, 244, 0.28)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'wax-beeswax': {
    ink: '#241405',
    quiet: '#42260b',
    solidBg: '#291706',
    onSolid: '#fff0cf',
    border: 'rgba(36, 20, 5, 0.44)',
    inputBg: 'rgba(255, 248, 226, 0.22)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
  'wax-silicone': {
    ink: '#240908',
    quiet: '#3d1311',
    solidBg: '#290a09',
    onSolid: '#ffeae8',
    border: 'rgba(36, 9, 8, 0.46)',
    inputBg: 'rgba(255, 242, 240, 0.20)',
    textShadow: 'none',
    titleTracking: '-0.02em',
    labelTracking: '0.06em',
  },
} as const satisfies Record<FinishId, MaterialTextTheme>

export function resolveMaterialTextTheme(
  finishId: FinishId,
  currentColor?: string | null,
): MaterialTextTheme {
  const base = MATERIAL_TEXT_THEMES[finishId]
  const presetColor = finishes[finishId].color
  if (!currentColor || !presetColor || currentColor.toLowerCase() === presetColor.toLowerCase()) {
    return base
  }
  const darkSurface = luminance(currentColor) < 0.179
  if (darkSurface) {
    return {
      ...base,
      ink: '#f6f7f9',
      quiet: 'rgba(236, 240, 245, 0.78)',
      solidBg: '#f6f7f9',
      onSolid: '#14161a',
      border: 'rgba(246, 247, 249, 0.38)',
      inputBg: 'rgba(255, 255, 255, 0.08)',
      textShadow: 'none',
    }
  }
  return {
    ...base,
    ink: '#121417',
    quiet: '#2d323b',
    solidBg: '#121417',
    onSolid: '#f6f7f9',
    border: 'rgba(18, 20, 23, 0.42)',
    inputBg: 'rgba(255, 255, 255, 0.30)',
    textShadow: 'none',
  }
}

export function materialTextStyle(theme: MaterialTextTheme): CSSProperties {
  // SAFETY: React's CSSProperties excludes `--*` custom properties unless cast.
  return {
    '--mf-ink': theme.ink,
    '--mf-quiet': theme.quiet,
    '--mf-solid-bg': theme.solidBg,
    '--mf-on-ink': theme.onSolid,
    '--mf-border': theme.border,
    '--mf-input-bg': theme.inputBg,
    '--mf-text-shadow': theme.textShadow,
    '--mf-title-tracking': theme.titleTracking,
    '--mf-label-tracking': theme.labelTracking,
  } as CSSProperties
}
