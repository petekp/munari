// Paint ink profiles — per-material surface reaction constants and hints.

import type { MaterialPresetId } from './paintTypes'

export type InkTextureKind =
  | 'paper-tooth'
  | 'brushed-h'
  | 'dots'
  | 'honeycomb'
  | 'velvet-pile'
  | 'facets'
  | 'gloss'
  | 'glass-clear'
  | 'glass-frosted'
  | 'wax'
  | 'matte'

export interface MaterialInkProfile {
  readonly texture: InkTextureKind
  /** Base graphite/pencil opacity multiplier (0..1). */
  readonly pencilAdhesion: number
  /** Probability of dry pencil skipping/skating on smooth slick surfaces (0..1). */
  readonly pencilSkip: number
  /** Brush stroke opacity multiplier (0..1). */
  readonly brushOpacity: number
  /** Soft diffusion radius in content px (e.g. velvet nap absorption). */
  readonly spreadPx: number
  /** Horizontal grain streakiness factor for brushed metal. */
  readonly streakX: number
  /** Droplet beading strength for hydrophobic wax & clear glass spraypaint (0..1). */
  readonly beadStrength: number
  /** Wet gravity drip factor for glossy lacquer, ceramic, and clear glass (0..1). */
  readonly dripRate: number
  /** Fraction of ink remaining after one eraser pass (0 = wipes clean, 0.55 = stains). */
  readonly eraseResistance: number
  /** Concise 1-line UI explanation of how tools react to this material. */
  readonly hint: string
}

export interface InkBuffer {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray
  readonly dripMap: Float32Array
}

export const MATERIAL_INK_PROFILES = {
  'matte-paint': {
    texture: 'matte',
    pencilAdhesion: 0.88,
    pencilSkip: 0.04,
    brushOpacity: 0.92,
    spreadPx: 0.4,
    streakX: 0,
    beadStrength: 0,
    dripRate: 0,
    eraseResistance: 0.05,
    hint: 'Even matte tooth — crisp pencil lines and smooth spray.',
  },
  'lacquer-gloss': {
    texture: 'gloss',
    pencilAdhesion: 0.38,
    pencilSkip: 0.48,
    brushOpacity: 0.78,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.25,
    dripRate: 0.95,
    eraseResistance: 0,
    hint: 'Pencil skips on slick lacquer; heavy spray drips downward.',
  },
  'lacquer-piano': {
    texture: 'gloss',
    pencilAdhesion: 0.34,
    pencilSkip: 0.52,
    brushOpacity: 0.76,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.28,
    dripRate: 1,
    eraseResistance: 0,
    hint: 'Mirror coat rejects dry pencil; wet spray runs in drips.',
  },
  'polymer-satin': {
    texture: 'matte',
    pencilAdhesion: 0.62,
    pencilSkip: 0.16,
    brushOpacity: 0.88,
    spreadPx: 0.2,
    streakX: 0,
    beadStrength: 0.12,
    dripRate: 0.15,
    eraseResistance: 0.02,
    hint: 'Satin plastic — light pencil drag, smooth even spray.',
  },
  'ceramic-glaze': {
    texture: 'gloss',
    pencilAdhesion: 0.4,
    pencilSkip: 0.44,
    brushOpacity: 0.82,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.32,
    dripRate: 0.88,
    eraseResistance: 0,
    hint: 'Glazed porcelain — faint pencil skips, spray pools and drips.',
  },
  'aluminum-anodized': {
    texture: 'brushed-h',
    pencilAdhesion: 0.58,
    pencilSkip: 0.12,
    brushOpacity: 0.84,
    spreadPx: 0,
    streakX: 0.9,
    beadStrength: 0.1,
    dripRate: 0.2,
    eraseResistance: 0.04,
    hint: 'Brushed grooves streak pencil & spray horizontally.',
  },
  'titanium-brushed': {
    texture: 'brushed-h',
    pencilAdhesion: 0.62,
    pencilSkip: 0.1,
    brushOpacity: 0.86,
    spreadPx: 0,
    streakX: 1,
    beadStrength: 0.08,
    dripRate: 0.15,
    eraseResistance: 0.06,
    hint: 'Fine titanium grain pulls marks into metallic streaks.',
  },
  'foil-crumpled': {
    texture: 'facets',
    pencilAdhesion: 0.66,
    pencilSkip: 0.22,
    brushOpacity: 0.82,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.18,
    dripRate: 0.1,
    eraseResistance: 0.04,
    hint: 'Ink catches sharp crumpled foil ridges and skips hollows.',
  },
  'foil-holographic': {
    texture: 'gloss',
    pencilAdhesion: 0.42,
    pencilSkip: 0.38,
    brushOpacity: 0.78,
    spreadPx: 0,
    streakX: 0.25,
    beadStrength: 0.25,
    dripRate: 0.45,
    eraseResistance: 0,
    hint: 'Slick film skims pencil; spray mist lets prism glint show.',
  },
  'foil-oil-slick': {
    texture: 'gloss',
    pencilAdhesion: 0.4,
    pencilSkip: 0.4,
    brushOpacity: 0.76,
    spreadPx: 0,
    streakX: 0.2,
    beadStrength: 0.3,
    dripRate: 0.55,
    eraseResistance: 0,
    hint: 'Slick oil-film skips dry strokes; spray beads & runs.',
  },
  velvet: {
    texture: 'velvet-pile',
    pencilAdhesion: 0.72,
    pencilSkip: 0.02,
    brushOpacity: 0.82,
    spreadPx: 2.6,
    streakX: 0,
    beadStrength: 0,
    dripRate: 0,
    eraseResistance: 0.58,
    hint: 'Plush nap diffuses marks softly and resists erasing.',
  },
  'paper-cold-press': {
    texture: 'paper-tooth',
    pencilAdhesion: 0.96,
    pencilSkip: 0.02,
    brushOpacity: 0.94,
    spreadPx: 0.6,
    streakX: 0,
    beadStrength: 0,
    dripRate: 0,
    eraseResistance: 0.1,
    hint: 'Heavy paper tooth grips rich graphite in textured ridges.',
  },
  'paper-kraft': {
    texture: 'paper-tooth',
    pencilAdhesion: 0.92,
    pencilSkip: 0.03,
    brushOpacity: 0.92,
    spreadPx: 0.5,
    streakX: 0,
    beadStrength: 0,
    dripRate: 0,
    eraseResistance: 0.12,
    hint: 'Fibrous kraft tooth catches dry strokes and absorbs spray.',
  },
  'rubber-soft': {
    texture: 'matte',
    pencilAdhesion: 0.74,
    pencilSkip: 0.08,
    brushOpacity: 0.9,
    spreadPx: 0.5,
    streakX: 0,
    beadStrength: 0.08,
    dripRate: 0,
    eraseResistance: 0.18,
    hint: 'Matte rubber grabs dense marks that rub off slightly smudged.',
  },
  'rubber-grip': {
    texture: 'dots',
    pencilAdhesion: 0.94,
    pencilSkip: 0.02,
    brushOpacity: 0.9,
    spreadPx: 0.1,
    streakX: 0,
    beadStrength: 0.15,
    dripRate: 0,
    eraseResistance: 0.14,
    hint: 'Raised grip dots catch dark rubbings while valleys stay clean.',
  },
  'wax-candle': {
    texture: 'wax',
    pencilAdhesion: 0.68,
    pencilSkip: 0.1,
    brushOpacity: 0.72,
    spreadPx: 0.3,
    streakX: 0,
    beadStrength: 0.82,
    dripRate: 0.08,
    eraseResistance: 0.06,
    hint: 'Hydrophobic wax makes spray bead into clustered droplets.',
  },
  'wax-beeswax': {
    texture: 'honeycomb',
    pencilAdhesion: 0.84,
    pencilSkip: 0.04,
    brushOpacity: 0.82,
    spreadPx: 0.2,
    streakX: 0,
    beadStrength: 0.62,
    dripRate: 0.05,
    eraseResistance: 0.1,
    hint: 'Pencil traces raised hex comb rims; spray beads inside cells.',
  },
  'glass-clear': {
    texture: 'glass-clear',
    pencilAdhesion: 0.32,
    pencilSkip: 0.54,
    brushOpacity: 0.52,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.76,
    dripRate: 0.68,
    eraseResistance: 0,
    hint: 'Pencil squeaks/skips; brush glazes glass; spray frosts & drips.',
  },
  'glass-frosted': {
    texture: 'glass-frosted',
    pencilAdhesion: 0.92,
    pencilSkip: 0.02,
    brushOpacity: 0.86,
    spreadPx: 0.8,
    streakX: 0,
    beadStrength: 0.08,
    dripRate: 0,
    eraseResistance: 0.08,
    hint: 'Acid-etched tooth grips pencil like velvet chalk.',
  },
  'glass-crystal': {
    texture: 'glass-clear',
    pencilAdhesion: 0.3,
    pencilSkip: 0.56,
    brushOpacity: 0.5,
    spreadPx: 0,
    streakX: 0,
    beadStrength: 0.8,
    dripRate: 0.62,
    eraseResistance: 0,
    hint: 'Smooth prism skips dry pencil; spray frosts refraction & drips.',
  },
} as const satisfies Record<MaterialPresetId, MaterialInkProfile>

export function getMaterialInkProfile(id: MaterialPresetId): MaterialInkProfile {
  return MATERIAL_INK_PROFILES[id]
}

export function getMaterialReactionHint(id: MaterialPresetId): string {
  return MATERIAL_INK_PROFILES[id].hint
}
