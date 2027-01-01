// Paint materials — maps MS Paint shape presets to Munari's 23 physical
// SurfaceFinish definitions so every drawn shape wears real PBR lobes, relief,
// sheen, subsurface scatter, thin-film iridescence, or refractive glass.
//
// The law: base finish constants come strictly from the welded recipe copy
// (`../material-finishes/recipe/finishes`), never duplicated. Sculpted shapes
// zero `finish.edge.width` so their deformed mesh carries the single bevel;
// flat glass and flat rounded shapes keep `finish.edge.width` clamped safely
// inside the shape's shorter side so tiny shapes never fold or divide by zero.
//
// Ownership: `paintTypes.ts` owns preset ids; this module owns the catalog,
// swatch metadata, finish resolution, and prewarm list.

import { pageShadow, type PrewarmedSurface, type SurfaceFinish } from '@petepetrash/munari/gpu'
import {
  aluminumBlue,
  ceramicCeladon,
  foilCrumpled,
  foilHolographic,
  foilOilSlick,
  glassClear,
  glassCrystal,
  glassFrosted,
  lacquerBlack,
  lacquerCrimson,
  paperColdPress,
  paperKraft,
  polymerCharcoal,
  rubberBlack,
  rubberGrip,
  titaniumBrushed,
  velvetMidnight,
  waxBeeswax,
  waxCandle,
} from '../material-finishes/recipe/finishes'
import type { MaterialGroup, MaterialPresetId, PaintShape, ShapeProfile } from './paintTypes'

export interface MaterialCatalogEntry {
  readonly id: MaterialPresetId
  readonly label: string
  readonly shortLabel: string
  readonly group: MaterialGroup
  readonly swatch: string
  readonly defaultColor: string
  readonly defaultProfile: ShapeProfile
  readonly isGlass: boolean
  readonly baseFinish: Readonly<SurfaceFinish>
}

const MATTE_PAINT_BASE: Readonly<SurfaceFinish> = {
  color: '#d9534f',
  roughness: 0.78,
  metalness: 0,
  ior: 1.48,
  specularIntensity: 0.45,
  edge: { width: 4, rimColor: null },
  detail: { kind: 'fiber', scale: 5, depth: 0.02 },
}

export const MATERIAL_CATALOG: readonly MaterialCatalogEntry[] = [
  // ── Coats & Paint ──────────────────────────────────────────────────────
  {
    id: 'matte-paint',
    label: 'Matte Gouache',
    shortLabel: 'Matte',
    group: 'Coats & Paint',
    swatch: 'linear-gradient(135deg, #f3f3f0 0%, #d8d8d2 100%)',
    defaultColor: '#e05a47',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: MATTE_PAINT_BASE,
  },
  {
    id: 'lacquer-gloss',
    label: 'Crimson Lacquer',
    shortLabel: 'Lacquer',
    group: 'Coats & Paint',
    swatch: 'linear-gradient(135deg, #ff707f 0%, #b31224 42%, #5c0612 100%)',
    defaultColor: '#b81d24',
    defaultProfile: 'pillow',
    isGlass: false,
    baseFinish: { ...lacquerCrimson, lightGain: 1.25 },
  },
  {
    id: 'lacquer-piano',
    label: 'Piano Black',
    shortLabel: 'Piano',
    group: 'Coats & Paint',
    swatch: 'linear-gradient(135deg, #5e6168 0%, #16171a 45%, #050507 100%)',
    defaultColor: '#121316',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...lacquerBlack, lightGain: 1.55 },
  },
  {
    id: 'polymer-satin',
    label: 'Satin Polymer',
    shortLabel: 'Polymer',
    group: 'Coats & Paint',
    swatch: 'linear-gradient(135deg, #7f8792 0%, #3a3d42 60%, #242629 100%)',
    defaultColor: '#3d5a80',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...polymerCharcoal, lightGain: 1.25 },
  },
  {
    id: 'ceramic-glaze',
    label: 'Celadon Ceramic',
    shortLabel: 'Ceramic',
    group: 'Coats & Paint',
    swatch: 'linear-gradient(135deg, #edf4ea 0%, #a5bba6 55%, #6d856f 100%)',
    defaultColor: '#a5bba6',
    defaultProfile: 'dish',
    isGlass: false,
    baseFinish: { ...ceramicCeladon, lightGain: 1.4 },
  },

  // ── Metals & Foils ─────────────────────────────────────────────────────
  {
    id: 'aluminum-anodized',
    label: 'Anodized Aluminum',
    shortLabel: 'Alum',
    group: 'Metals & Foils',
    swatch: 'linear-gradient(90deg, #4b70a1 0%, #b9d4f7 48%, #4b70a1 100%)',
    defaultColor: '#5c8fd6',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...aluminumBlue, lightGain: 1.35 },
  },
  {
    id: 'titanium-brushed',
    label: 'Brushed Titanium',
    shortLabel: 'Titan',
    group: 'Metals & Foils',
    swatch: 'linear-gradient(90deg, #78746f 0%, #e5e2dc 50%, #78746f 100%)',
    defaultColor: '#bab6b0',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...titaniumBrushed, lightGain: 1.2 },
  },
  {
    id: 'foil-crumpled',
    label: 'Crumpled Foil',
    shortLabel: 'Foil',
    group: 'Metals & Foils',
    swatch: 'conic-gradient(from 40deg, #ffffff, #8b8f94, #f2f4f6, #6d7176, #ffffff)',
    defaultColor: '#e4e7eb',
    defaultProfile: 'crumpled',
    isGlass: false,
    baseFinish: { ...foilCrumpled, lightGain: 1.75 },
  },
  {
    id: 'foil-holographic',
    label: 'Holographic Foil',
    shortLabel: 'Holo',
    group: 'Metals & Foils',
    swatch: 'linear-gradient(125deg, #ff99d6, #7fe3ff, #b3ff9c, #ffe37f)',
    defaultColor: '#c4c7ce',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...foilHolographic, lightGain: 1.65 },
  },
  {
    id: 'foil-oil-slick',
    label: 'Oil-Slick Foil',
    shortLabel: 'Oil',
    group: 'Metals & Foils',
    swatch: 'linear-gradient(135deg, #7d3fd1, #1ea3a3, #c99e2c, #a3287c)',
    defaultColor: '#565a66',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...foilOilSlick, lightGain: 1.7 },
  },

  // ── Tactile & Organic ──────────────────────────────────────────────────
  {
    id: 'velvet',
    label: 'Velvet Cloth',
    shortLabel: 'Velvet',
    group: 'Tactile & Organic',
    swatch: 'radial-gradient(circle at 35% 30%, #6d7be8 0%, #1d2659 60%, #0b0f26 100%)',
    defaultColor: '#1b2554',
    defaultProfile: 'pillow',
    isGlass: false,
    baseFinish: { ...velvetMidnight, lightGain: 2.8 },
  },
  {
    id: 'paper-cold-press',
    label: 'Cold-Press Paper',
    shortLabel: 'Paper',
    group: 'Tactile & Organic',
    swatch: 'linear-gradient(135deg, #fffdf6 0%, #ece2cb 100%)',
    defaultColor: '#f3ebd8',
    defaultProfile: 'flat',
    isGlass: false,
    baseFinish: { ...paperColdPress, lightGain: 1.25 },
  },
  {
    id: 'paper-kraft',
    label: 'Kraft Paper',
    shortLabel: 'Kraft',
    group: 'Tactile & Organic',
    swatch: 'linear-gradient(135deg, #d7b288 0%, #a67b4d 100%)',
    defaultColor: '#be956a',
    defaultProfile: 'flat',
    isGlass: false,
    baseFinish: { ...paperKraft, lightGain: 1.3 },
  },
  {
    id: 'rubber-soft',
    label: 'Soft-Touch Rubber',
    shortLabel: 'Rubber',
    group: 'Tactile & Organic',
    swatch: 'linear-gradient(135deg, #5e6168 0%, #2a2b2e 75%)',
    defaultColor: '#2d2f34',
    defaultProfile: 'pillow',
    isGlass: false,
    baseFinish: { ...rubberBlack, lightGain: 1.4 },
  },
  {
    id: 'rubber-grip',
    label: 'Grip Rubber',
    shortLabel: 'Grip',
    group: 'Tactile & Organic',
    swatch: 'radial-gradient(#ff9b6a 20%, transparent 25%) 0 0/6px 6px, #d4561f',
    defaultColor: '#d4561f',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...rubberGrip, lightGain: 1.25 },
  },
  {
    id: 'wax-candle',
    label: 'Paraffin Wax',
    shortLabel: 'Wax',
    group: 'Tactile & Organic',
    swatch: 'linear-gradient(135deg, #fffaf0 0%, #e7d7b8 100%)',
    defaultColor: '#efe5cf',
    defaultProfile: 'pillow',
    isGlass: false,
    baseFinish: { ...waxCandle, lightGain: 1.75 },
  },
  {
    id: 'wax-beeswax',
    label: 'Beeswax Comb',
    shortLabel: 'Beeswax',
    group: 'Tactile & Organic',
    swatch: 'linear-gradient(135deg, #f8cf76 0%, #b57721 100%)',
    defaultColor: '#d99a3a',
    defaultProfile: 'slab',
    isGlass: false,
    baseFinish: { ...waxBeeswax, lightGain: 1.25 },
  },

  // ── Glass & Optics ─────────────────────────────────────────────────────
  {
    id: 'glass-clear',
    label: 'Clear Glass',
    shortLabel: 'Glass',
    group: 'Glass & Optics',
    swatch: 'linear-gradient(145deg, rgba(255,255,255,0.92), rgba(205,228,220,0.45) 55%, rgba(255,255,255,0.75))',
    defaultColor: '#e9f6f2',
    defaultProfile: 'slab',
    isGlass: true,
    baseFinish: { ...glassClear, environment: 'even' },
  },
  {
    id: 'glass-frosted',
    label: 'Frosted Glass',
    shortLabel: 'Frost',
    group: 'Glass & Optics',
    swatch: 'linear-gradient(145deg, rgba(255,255,255,0.95), rgba(210,218,228,0.68))',
    defaultColor: '#eef2f6',
    defaultProfile: 'flat',
    isGlass: true,
    baseFinish: { ...glassFrosted, environment: 'even' },
  },
  {
    id: 'glass-crystal',
    label: 'Crystal Prism',
    shortLabel: 'Crystal',
    group: 'Glass & Optics',
    swatch: 'linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(160,220,255,0.5) 45%, rgba(255,180,240,0.55) 75%, #ffffff 100%)',
    defaultColor: '#f5f8ff',
    defaultProfile: 'pillow',
    isGlass: true,
    baseFinish: { ...glassCrystal, environment: 'even' },
  },
]

const CATALOG_MAP = new Map<MaterialPresetId, MaterialCatalogEntry>(
  MATERIAL_CATALOG.map((entry) => [entry.id, entry]),
)

export function getMaterialEntry(id: MaterialPresetId): MaterialCatalogEntry {
  return CATALOG_MAP.get(id) ?? MATERIAL_CATALOG[0]!
}

export const MATERIAL_GROUPS: readonly MaterialGroup[] = [
  'Coats & Paint',
  'Metals & Foils',
  'Tactile & Organic',
  'Glass & Optics',
]

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isSimpleOutlineKind(kind: PaintShape['kind']): boolean {
  return kind === 'rectangle' || kind === 'rounded-rect' || kind === 'ellipse'
}

function resolveGlassFinish(
  shape: PaintShape,
  base: Readonly<SurfaceFinish>,
  minDim: number,
  isDeformed: boolean,
  outlineOnly: boolean,
  showRim: boolean,
): SurfaceFinish {
  const baseTrans = base.transmission ?? { amount: 1, thickness: 18, dispersion: 0 }
  const profileScale = shape.profile === 'pillow' ? 0.16 : 0.11
  const scaledThickness = clamp(minDim * profileScale * (shape.thickness / 18), 3, 56)
  const flatEdge = shape.profile === 'pillow'
    ? Math.floor(clamp(minDim * 0.44, 3, 90))
    : Math.floor(clamp(minDim * 0.14, 3, 28))
  const edgeWidth = isDeformed || !isSimpleOutlineKind(shape.kind) ? (isDeformed ? 0 : flatEdge) : flatEdge
  return {
    ...base,
    color: outlineOnly ? null : shape.color,
    text: outlineOnly ? base.text : 'lit',
    transmission: {
      amount: outlineOnly ? 0.85 : baseTrans.amount,
      thickness: scaledThickness,
      dispersion: baseTrans.dispersion,
    },
    edge: { width: edgeWidth, rimColor: showRim ? shape.rimColor : null },
    environment: 'even',
  }
}

/**
 * Resolves the exact `SurfaceFinish` for one `PaintShape` at its rendered pixel
 * size. Sculpted meshes own their bevel in vertices, so `finish.edge.width` is
 * zeroed there to avoid double-beveling; flat glass keeps its edge bevel scaled
 * to the shorter side so refraction works cleanly even on tiny shapes.
 */
export function resolvePaintShapeFinish(
  shape: PaintShape,
  widthPx: number,
  heightPx: number,
  isDeformed: boolean,
): SurfaceFinish {
  const entry = getMaterialEntry(shape.material)
  const base = entry.baseFinish
  const minDim = Math.max(8, Math.min(widthPx, heightPx))
  const outlineOnly = shape.fillMode === 'outline'
  const showRim = shape.fillMode === 'fill-outline' && shape.strokeWidth > 0

  if (entry.isGlass) {
    return resolveGlassFinish(shape, base, minDim, isDeformed, outlineOnly, showRim)
  }

  // Sculpted meshes own their bevel via vertex normals; flat shapes use the shader edge bevel.
  const bevelWidth = isDeformed ? 0 : Math.floor(clamp(base.edge?.width ?? 4, 0, minDim * 0.35))
  const detail = shape.profile === 'crumpled' && base.detail?.kind === 'crumple' ? null : base.detail

  return {
    ...base,
    color: outlineOnly ? null : shape.color,
    text: outlineOnly ? base.text : 'lit',
    edge: { width: bevelWidth, rimColor: showRim ? shape.rimColor : (base.edge?.rimColor ?? null) },
    detail,
  }
}

const PREWARM_SHADOW = [pageShadow({ opacity: 0.28, blur: 16, elevationScale: 0.42 })]

export const PREWARM_SURFACES: readonly PrewarmedSurface[] = [
  { finish: lacquerCrimson, effects: PREWARM_SHADOW, motion: 'bends' },
  { finish: velvetMidnight, effects: PREWARM_SHADOW, motion: 'bends' },
  { finish: titaniumBrushed, effects: PREWARM_SHADOW, motion: 'bends' },
  { finish: glassCrystal, effects: PREWARM_SHADOW, motion: 'bends' },
  { finish: { ...glassClear, environment: 'even' }, effects: PREWARM_SHADOW, motion: 'moves' },
]
