// The logo's tuning sliders — the LogoKnobs rows the tweak panel shows, with each row's range.

import { type LogoKnobs } from './logoLaw'

// The panel shows the subset of LogoKnobs still being tuned by eye. The
// settled ones ship at LOGO_DEFAULTS and move in logoLaw.ts; adding a row
// back here exposes one again. The shader gate drives knobs through
// `window.__logo` rather than this list, so hiding a row cannot silently
// drop a material from its walk.
export const SLIDERS: {
  key: keyof LogoKnobs
  label: string
  min: number
  max: number
  step: number
  sceneOnly?: boolean
}[] = [
  // 0.9, not 1: gloss becomes fx, the mix weight in
  // `mix(base.rgb, aces(lit) * base.a, fx)` (logoNodes.ts). At exactly 1
  // the page's own texel leaves the blend and the letters render from
  // lighting alone, which comes up black (2026-08-15). The cap is on what
  // the panel can ask for; LogoKnobs still carries the full range.
  { key: 'gloss', label: 'Gloss', min: 0, max: 0.9, step: 0.05, sceneOnly: true },
  { key: 'polish', label: 'Polish', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'sheen', label: 'Sheen', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'irid', label: 'Iridescence', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'glow', label: 'Glow', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'jelly', label: 'Jelly', min: 0, max: 1, step: 0.05, sceneOnly: true },
  { key: 'prism', label: 'Prism', min: 0, max: 1, step: 0.05, sceneOnly: true },
  // Not 'relief px': the number is a gain referenced to 22, and the px
  // it buys are per-material (LogoKnobs.relief).
  { key: 'relief', label: 'Relief', min: 0, max: 60, step: 2, sceneOnly: true },
  { key: 'extrude', label: 'Extrude (px)', min: 0, max: 80, step: 2, sceneOnly: true },
  { key: 'lightYaw', label: 'Light yaw (°)', min: -80, max: 80, step: 1, sceneOnly: true },
  { key: 'lightPitch', label: 'Light pitch (°)', min: -45, max: 80, step: 1, sceneOnly: true },
  { key: 'key', label: 'Key light', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'keySoft', label: 'Key softness', min: 0.2, max: 2, step: 0.05, sceneOnly: true },
  { key: 'room', label: 'Room light', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'waveScale', label: 'Wave scale', min: 0.3, max: 3, step: 0.05, sceneOnly: true },
  { key: 'waveSpeed', label: 'Wave speed', min: 0, max: 3, step: 0.05, sceneOnly: true },
  { key: 'waveAngle', label: 'Wave angle (°)', min: -90, max: 90, step: 5, sceneOnly: true },
]
