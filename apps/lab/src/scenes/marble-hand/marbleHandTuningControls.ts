// Marble-hand tuning controls — the panel's fields and the restore law.
//
// The law: a stored value comes back exactly as it was saved when it is in
// range, and a value the panel cannot offer falls back to the default.
// The fault, 2026-09-01: snapping restored values to their step drifted an
// untouched 7° field to 6.9° on reload. On 2026-12-15 the shadow resolution
// was not restored at all, because its select had no entry here.
//
// Ownership: marbleHandTuning.ts owns the values; this file owns how the
// panel offers, bounds and restores them.

import type { MarbleHandThemeId } from './marbleHandThemes'
import { marbleHandTuning, type MarbleHandFinish, type MarbleHandNumberKey, type MarbleHandTuning } from './marbleHandTuning.ts'

export interface MarbleHandControl {
  key: MarbleHandNumberKey
  label: string
  min: number
  max: number
  step: number
  unit?: string
  degrees?: boolean
}

export interface MarbleHandControlGroup {
  title: string
  description: string
  initiallyOpen?: boolean
  material?: MarbleHandFinish
  theme?: MarbleHandThemeId
  controls: readonly MarbleHandControl[]
}

// Snap before publishing, not only when displaying. A typed 3.25 on a
// 0.1-step field otherwise draws 3.3 while the light still uses 3.25.
export function normalizeMarbleHandInput(control: MarbleHandControl, value: number): number | null {
  if (!Number.isFinite(value)) return null
  const bounded = Math.min(control.max, Math.max(control.min, value))
  const steps = Math.round((bounded - control.min) / control.step)
  const decimals = control.step.toString().split('.')[1]?.length ?? 0
  const snapped = Number((control.min + steps * control.step).toFixed(decimals))
  return control.degrees ? snapped * Math.PI / 180 : snapped
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const MARBLE_HAND_FINISHES = new Set<MarbleHandFinish>(['marble', 'chrome'])
const MARBLE_HAND_COLOR_KEYS = ['stoneColor', 'veinColor', 'chromeTint', 'strokeColor', 'lightColor'] as const
const MARBLE_HAND_BOOLEAN_KEYS = [
  'motionEnabled', 'keepAbovePage', 'tapEnabled', 'pinchEnabled', 'strokeEnabled', 'shadowsEnabled',
] as const

/** The shadow map sizes the Shadows panel offers. */
export const MARBLE_HAND_SHADOW_MAPS = [
  { size: 512, label: '512 · fast' },
  { size: 1024, label: '1024' },
  { size: 2048, label: '2048 · balanced' },
  { size: 4096, label: '4096 · fine' },
] as const

// Turns a stored bag — shaped like MarbleHandTuning but not necessarily
// valid at runtime (an older build, a hand-edited localStorage entry) —
// into a complete, in-range tuning object. Restore clamps to a control's
// bounds but never snaps to its step: authored defaults sit off the step
// grid (maxTilt 0.12rad is 6.8755° on a 0.1° step), and the marble-hand
// gate requires an untouched field to survive a reload with its exact
// value (2026-09-01, restore-snapping drifted it to 6.9°). Step snapping
// belongs to typed input only (normalizeMarbleHandInput). Bounds are in
// display units, so a degrees field clamps in degrees, not radians.
export function normalizeMarbleHandTuning(raw: MarbleHandTuning): MarbleHandTuning {
  const next = { ...marbleHandTuning }
  for (const group of MARBLE_HAND_GROUPS) {
    for (const control of group.controls) {
      const stored = raw[control.key]
      if (!Number.isFinite(stored)) continue
      const display = control.degrees ? (stored * 180) / Math.PI : stored
      const bounded = Math.min(control.max, Math.max(control.min, display))
      // An in-range value keeps its stored bits: the deg→rad round trip
      // alone shifts a radian value by 1 ULP, which the gate's exact-
      // radians clause counts as a change.
      next[control.key] = bounded === display ? stored : control.degrees ? (bounded * Math.PI) / 180 : bounded
    }
  }
  for (const key of MARBLE_HAND_COLOR_KEYS) {
    if (HEX_COLOR.test(raw[key])) next[key] = raw[key].toLowerCase()
  }
  for (const key of MARBLE_HAND_BOOLEAN_KEYS) {
    if (raw[key] === true || raw[key] === false) next[key] = raw[key]
  }
  if (MARBLE_HAND_FINISHES.has(raw.materialMode)) next.materialMode = raw.materialMode
  if (MARBLE_HAND_SHADOW_MAPS.some((map) => map.size === raw.shadowMapSize)) next.shadowMapSize = raw.shadowMapSize
  return next
}

// Angle ranges are displayed in degrees; stored values stay in radians so
// the browser gate and frame loop keep one pose contract. These broad ranges
// are for exploration, with keepAbovePage providing the physical floor.
export const MARBLE_HAND_GROUPS: readonly MarbleHandControlGroup[] = [
  {
    title: 'Orientation',
    description: 'All three axes rotate around the fingertip.',
    initiallyOpen: true,
    controls: [
      { key: 'baseRotation', label: 'Direction · Z', min: 0, max: 360, step: 0.1, degrees: true },
      { key: 'sculptureRoll', label: 'Roll · X', min: -180, max: 180, step: 0.1, degrees: true },
      { key: 'sculpturePitch', label: 'Tilt · Y', min: -180, max: 180, step: 0.1, degrees: true },
    ],
  },
  {
    title: 'Size & height',
    description: 'Height is measured at the fingertip. Page clearance can raise it further.',
    controls: [
      { key: 'scale', label: 'Hand size', min: 0.25, max: 1.6, step: 0.01, unit: '×' },
      { key: 'mobileScale', label: 'Mobile size', min: 0.25, max: 1, step: 0.01, unit: '×' },
      { key: 'heightPx', label: 'Hover height', min: 4, max: 240, step: 1, unit: 'px' },
      { key: 'pressHeightPx', label: 'Press height', min: 4, max: 240, step: 1, unit: 'px' },
    ],
  },
  {
    title: 'Movement',
    description: 'Higher settle speed makes the hand stop rocking sooner.',
    controls: [
      { key: 'poseDamping', label: 'Settle speed', min: 2, max: 120, step: 0.5, unit: '/s' },
      { key: 'velocityTilt', label: 'Tilt sensitivity', min: 0, max: 0.08, step: 0.0001 },
      { key: 'maxTilt', label: 'Rock limit', min: 0, max: 180, step: 0.1, degrees: true },
      { key: 'maxSpin', label: 'Spin limit', min: 0, max: 180, step: 0.1, degrees: true },
      { key: 'pressPitch', label: 'Press tilt', min: -180, max: 180, step: 0.1, degrees: true },
    ],
  },
  {
    title: 'Idle tap',
    description: 'The three curled fingers drum while the pointer rests. The index fingertip never moves.',
    controls: [
      { key: 'tapIdleDelayMs', label: 'Wait before tapping', min: 200, max: 5000, step: 50, unit: 'ms' },
      { key: 'tapPeriodMs', label: 'Tap period', min: 200, max: 2000, step: 10, unit: 'ms' },
      { key: 'tapLiftRad', label: 'Tap depth', min: 0, max: 60, step: 0.5, degrees: true },
    ],
  },
  {
    title: 'Pinch',
    description: 'Thumb and index close together while you press on text or drag to select it.',
    controls: [
      { key: 'pinchIndexRad', label: 'Index reach', min: 0, max: 45, step: 0.5, degrees: true },
      { key: 'pinchThumbRad', label: 'Thumb reach', min: 0, max: 45, step: 0.5, degrees: true },
    ],
  },
  {
    title: 'Marble',
    material: 'marble',
    description: 'Shape the stone, its veins, and reflected light.',
    controls: [
      { key: 'roughness', label: 'Roughness', min: 0.02, max: 1, step: 0.01 },
      { key: 'clearcoat', label: 'Polish', min: 0, max: 1, step: 0.01 },
      { key: 'clearcoatRoughness', label: 'Polish softness', min: 0.02, max: 1, step: 0.01 },
      { key: 'envMapIntensity', label: 'Environment reflection', min: 0, max: 4, step: 0.05 },
      { key: 'specularIntensity', label: 'Highlight strength', min: 0, max: 1, step: 0.01 },
      { key: 'ior', label: 'Refractive index', min: 1, max: 2.5, step: 0.01 },
      { key: 'veinStrength', label: 'Vein strength', min: 0, max: 3, step: 0.05 },
      { key: 'veinScale', label: 'Vein frequency', min: 0.25, max: 4, step: 0.05, unit: '×' },
    ],
  },
  {
    title: 'Chrome',
    material: 'chrome',
    description: 'Pure mirrored metal, with no stone veins. Your marble settings are kept separately.',
    controls: [
      { key: 'chromeRoughness', label: 'Mirror roughness', min: 0, max: 1, step: 0.001 },
      { key: 'chromeReflectionIntensity', label: 'Mirror reflection', min: 0, max: 4, step: 0.05 },
    ],
  },
  {
    title: 'Stroke',
    description: 'Width is in screen pixels. It stays the same at any distance from the camera.',
    controls: [
      { key: 'strokeWidthPx', label: 'Stroke width', min: 0, max: 12, step: 0.25, unit: 'px' },
      { key: 'strokeOpacity', label: 'Stroke opacity', min: 0, max: 1, step: 0.05 },
    ],
  },
  {
    title: 'Reflections',
    description: 'This is an upper limit. Unchanged reflections do not update. Hand movement stays smooth and uses its own frame rate.',
    controls: [
      { key: 'reflectionFps', label: 'Reflection frame rate', min: 1, max: 120, step: 1, unit: 'fps' },
    ],
  },
  {
    title: 'Lighting',
    description: 'Page colors light the hand. The key light shapes its shadow; the HTML stays unchanged.',
    controls: [
      { key: 'keyIntensity', label: 'Key light', min: 0, max: 8, step: 0.1 },
      { key: 'ambientIntensity', label: 'Fill light', min: 0, max: 3, step: 0.05 },
      { key: 'pageLightIntensity', label: 'Page light', min: 0, max: 60000, step: 1000 },
      { key: 'roomBounce', label: 'Room bounce', min: 0, max: 1, step: 0.01 },
      { key: 'lightX', label: 'Light horizontal', min: -1000, max: 1000, step: 10, unit: 'px' },
      { key: 'lightY', label: 'Light vertical', min: -1000, max: 1000, step: 10, unit: 'px' },
      { key: 'lightZ', label: 'Light height', min: 100, max: 1500, step: 10, unit: 'px' },
      { key: 'exposure', label: 'Exposure', min: 0.25, max: 2.5, step: 0.01 },
    ],
  },
  {
    title: 'Waves background',
    theme: 'waves',
    description: 'The silk field behind the poster. Zoom and warp reshape the folds; contrast and shift move the palette.',
    controls: [
      { key: 'wavesZoom', label: 'Pattern zoom', min: 0.8, max: 6, step: 0.1, unit: '×' },
      { key: 'wavesWarp', label: 'Warp depth', min: 0, max: 2, step: 0.05, unit: '×' },
      { key: 'wavesRipple', label: 'Fine ripple', min: 0, max: 0.15, step: 0.005 },
      { key: 'wavesContrast', label: 'Palette contrast', min: 0.5, max: 2.5, step: 0.05 },
      { key: 'wavesShift', label: 'Palette shift', min: -0.5, max: 0.5, step: 0.01 },
      { key: 'wavesSheen', label: 'Fold sheen', min: 0, max: 1, step: 0.01 },
      { key: 'wavesGloss', label: 'Traveling gloss', min: 0, max: 0.4, step: 0.01 },
      { key: 'wavesVignette', label: 'Vignette', min: 0, max: 0.5, step: 0.01 },
    ],
  },
  {
    title: 'Tide background',
    theme: 'tide',
    description: 'The luminous sea and its eclipse. A speed change jumps the phase once, then runs smoothly.',
    controls: [
      { key: 'tideHorizon', label: 'Horizon height', min: 0.05, max: 0.6, step: 0.01 },
      { key: 'tideLift', label: 'Eclipse height', min: 0.05, max: 0.6, step: 0.01 },
      { key: 'tideEclipseSize', label: 'Eclipse size', min: 0.06, max: 0.2, step: 0.002 },
      { key: 'tideSwell', label: 'Swell', min: 0, max: 2.5, step: 0.05, unit: '×' },
      { key: 'tideGlow', label: 'Filament glow', min: 0, max: 2, step: 0.05, unit: '×' },
      { key: 'tideHueShift', label: 'Glow hue', min: -0.5, max: 0.5, step: 0.01 },
      { key: 'tideSurgeRate', label: 'Surge speed', min: 0, max: 0.3, step: 0.005, unit: '/s' },
      { key: 'tideGlitter', label: 'Glitter', min: 0, max: 3, step: 0.05, unit: '×' },
      { key: 'tideGlade', label: 'Light path', min: 0, max: 1.5, step: 0.02 },
      { key: 'tideFlare', label: 'Lens flare', min: 0, max: 2, step: 0.05, unit: '×' },
      { key: 'tideStarDensity', label: 'Star density', min: 0, max: 1, step: 0.02 },
    ],
  },
  {
    title: 'Prism background',
    theme: 'prism',
    description: 'The kaleidoscope. Changing segments pops a mirror line into place; every other control moves smoothly.',
    controls: [
      { key: 'prismSegments', label: 'Mirror segments', min: 3, max: 16, step: 1 },
      { key: 'prismZoom', label: 'Glass zoom', min: 1, max: 5, step: 0.1, unit: '×' },
      { key: 'prismDispersion', label: 'Dispersion', min: 0, max: 0.05, step: 0.001 },
      { key: 'prismCells', label: 'Cell scale', min: 1, max: 8, step: 0.1, unit: '×' },
      { key: 'prismEdge', label: 'Edge glow', min: 0, max: 1.5, step: 0.05 },
      { key: 'prismGlint', label: 'Caustic glint', min: 0, max: 1, step: 0.05 },
      { key: 'prismCore', label: 'Core glow', min: 0, max: 1, step: 0.05 },
      { key: 'prismSpin', label: 'Spin speed', min: 0, max: 0.2, step: 0.005, unit: '/s' },
      { key: 'prismMorph', label: 'Morph speed', min: 0, max: 4, step: 0.05, unit: '×' },
      { key: 'prismPlates', label: 'Plate scale', min: 0.2, max: 1.5, step: 0.05, unit: '×' },
      { key: 'prismPlateTint', label: 'Plate tint', min: 0, max: 2, step: 0.05 },
      { key: 'prismDepth', label: 'Depth layer', min: 0, max: 2, step: 0.05 },
      { key: 'prismSpark', label: 'Sparkle', min: 0, max: 0.6, step: 0.01 },
    ],
  },
  {
    title: 'Shadows',
    description: 'Set the shadow weight, edge, and render quality.',
    controls: [
      { key: 'shadowIntensity', label: 'Shadow strength', min: 0, max: 1, step: 0.05 },
      { key: 'shadowRadius', label: 'Edge softness', min: 0, max: 12, step: 0.5 },
    ],
  },
]

export const MARBLE_HAND_ORIENTATIONS = [
  { id: 'classic', label: 'Classic', baseRotation: Math.PI * 0.75, sculptureRoll: 2.7, sculpturePitch: 0.45 },
  { id: 'palm', label: 'Palm', baseRotation: Math.PI * 0.75, sculptureRoll: -1.4, sculpturePitch: 0.25 },
  { id: 'profile', label: 'Profile', baseRotation: Math.PI * 0.75, sculptureRoll: 2.15, sculpturePitch: 0.55 },
  { id: 'upright', label: 'Upright', baseRotation: Math.PI / 2, sculptureRoll: 2.7, sculpturePitch: 0.45 },
] as const
