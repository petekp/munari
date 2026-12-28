// Materials catalog — the 24 materials of the page, each with its name and the
// finish it wears.
//
// The law: the page shows every shipped preset once, and one finish of its own. A preset added to the recipe fails the typecheck until it has a finish
// here, and a new glass preset until it has a name.
//
// Ownership: material-finishes owns the names of all but the glasses, which
// have none there. This module names those. materialsFinishes.ts owns the
// values, and materialsTable.tsx the order.

import type { SurfaceFinish } from '@petepetrash/munari/gpu'
import { FINISH_ORDER, type FinishId } from '../material-finishes/materialFinishesTuning'
import type { FinishPreset } from '../material-finishes/recipe/finishes'
import * as tuned from './materialsFinishes'

export type MaterialId = 'matte-sheen' | FinishPreset

const GLASS_NAMES = {
  'glass-crystal': 'Optical crystal',
  'glass-clear': 'Clear glass',
  'glass-cobalt': 'Cobalt glass',
  'glass-frosted': 'Frosted glass',
} satisfies Readonly<Record<Exclude<FinishPreset, FinishId>, string>>

const NAMES: ReadonlyMap<string, string> = new Map<string, string>([
  ...FINISH_ORDER.map(({ id, label }) => [id, label] as const),
  ...Object.entries(GLASS_NAMES),
  ['matte-sheen', 'Matte sheen'],
])

export function nameOf(id: MaterialId): string {
  const name = NAMES.get(id)
  if (name === undefined) throw new Error(`No name for the material ${id}`)
  return name
}

export const FINISHES = {
  'lacquer-black': tuned.pianoLacquer,
  'matte-sheen': tuned.matteSheen,
  'titanium-brushed': tuned.brushedTitanium,
  'lacquer-crimson': tuned.boxLacquer,
  'ceramic-celadon': tuned.celadonGlaze,
  'polymer-charcoal': tuned.satinPolymer,
  'rubber-black': tuned.softTouch,
  'rubber-grip': tuned.gripRubber,
  'rubber-silicone': tuned.cupSilicone,
  'wax-silicone': tuned.gelSilicone,
  'aluminum-blue': tuned.anodizedRod,
  'foil-oil-slick': tuned.oilSlickFoil,
  'foil-holographic': tuned.holographicRoll,
  'foil-crumpled': tuned.kitchenFoil,
  'velvet-midnight': tuned.curtainVelvet,
  'paper-office': tuned.letterPaper,
  'paper-kraft': tuned.wrappingKraft,
  'paper-cold-press': tuned.coldPress,
  'wax-candle': tuned.candleWax,
  'wax-beeswax': tuned.castBeeswax,
} satisfies Readonly<Record<Exclude<MaterialId, keyof typeof GLASS_NAMES>, Readonly<SurfaceFinish>>>

/** Each glass's finish for a piece `width` px wide. */
export const GLASS_FINISHES = {
  'glass-crystal': tuned.opticalCrystalAt,
  'glass-clear': tuned.clearTileAt,
  'glass-cobalt': tuned.cobaltDomeAt,
  'glass-frosted': tuned.etchedPaneAt,
} satisfies Readonly<Record<keyof typeof GLASS_NAMES, (width: number) => Readonly<SurfaceFinish>>>
