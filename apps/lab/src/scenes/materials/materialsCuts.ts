// Material cuts — the object each opaque material is made into on the table.
//
// The law: a material takes the shape people know it by, because the shape
// decides which highlights it can show. A flat card gives every finish the
// same one.
//
// Ownership: the materials*Law.ts files own the geometry, and
// materialsTable.css the sizes, which change with the window. The glasses are flat, so
// materialsTable.tsx places them.

import type { MaterialId } from './materialsCatalog'
import { bodyPanel, frustum, iceTray, slab, slabRadius, type FrustumCut } from './materialsBlockLaw'
import type { SampleShape } from './materialsMeshLaw'
import { grip, machinedRod, rolledCandle, twistedCandle } from './materialsRodLaw'
import { bowlLid, dish, flutedCup, mouse } from './materialsRoundLaw'
import { creased, crumpledSheet, curl, curtain, deckled, unrolled } from './materialsSheetLaw'

export interface Cut {
  readonly shape: SampleShape
  /** The box's CSS corner radius, for a shape whose corners are cut from its content. */
  readonly corner?: string
  /** The radius of a shape that draws its square content onto round corners. The page clips its flat color to match. */
  readonly outline?: string
}

const GLASSES = ['glass-crystal', 'glass-clear', 'glass-cobalt', 'glass-frosted'] as const

export type GlassId = (typeof GLASSES)[number]
export type SolidId = Exclude<MaterialId, GlassId>

export function isGlass(id: MaterialId): id is GlassId {
  return GLASSES.some((glass) => glass === id)
}

const THICK = 18
const SOFT_CORNER = Math.ceil(slabRadius(THICK, 12))
const HARD_ROUND = 4
const HARD_CORNER = Math.ceil(slabRadius(THICK, HARD_ROUND))

const round = (shape: SampleShape): Cut => ({ shape, outline: '50%' })

// The same corner as the shape's own, a share of the shorter side.
const cornerOf = (share: number) => `calc(var(--u) * min(var(--w), var(--h)) * ${share})`

const block = (cut: FrustumCut): Cut => ({ shape: frustum(cut), outline: cornerOf(cut.corner) })

// Heights and proportions are by eye.
const CUTS = {
  'lacquer-black': { shape: slab(THICK, 12, SOFT_CORNER, { height: 24, bend: 'x' }), corner: `${SOFT_CORNER}px` },
  'matte-sheen': { shape: bodyPanel(0.13, 0.05), outline: cornerOf(0.05) },
  'titanium-brushed': { shape: slab(THICK, HARD_ROUND, HARD_CORNER, { height: 40, bend: 'y' }), corner: `${HARD_CORNER}px` },
  'lacquer-crimson': round(bowlLid(0.04, 0.55)),
  'ceramic-celadon': round(dish(0.28)),
  'polymer-charcoal': block({ height: 0.46, inset: 0.16, corner: 0.14, soft: 0.05, dip: 0.14 }),
  'rubber-black': round(mouse(0.62)),
  'rubber-grip': { shape: grip() },
  'rubber-silicone': { shape: iceTray(3, 0.13, 0.1), outline: cornerOf(0.1) },
  'wax-silicone': round(flutedCup(0.5, 18)),
  'aluminum-blue': { shape: machinedRod() },
  'foil-oil-slick': { shape: curl(0.36, 1.35) },
  'foil-holographic': { shape: unrolled(0.24) },
  'foil-crumpled': { shape: crumpledSheet(0.13) },
  'velvet-midnight': { shape: curtain(0.13, 4) },
  'paper-office': { shape: creased([0, 0], [0.08, 0.01, 0.06, 0.17]) },
  'paper-kraft': { shape: creased([0.05, 0.01, 0.07, 0.03], [0.03, 0.07, 0.01, 0.05]) },
  'paper-cold-press': { shape: deckled(0.018) },
  'wax-candle': { shape: twistedCandle(4) },
  'wax-beeswax': { shape: rolledCandle() },
} satisfies Readonly<Record<SolidId, Cut>>

export function cutOf(id: SolidId): Cut {
  return CUTS[id]
}
