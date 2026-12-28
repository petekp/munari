// Table finishes — the 24 materials as this page tunes them, as plain finish
// values.
//
// Each is a complete `finish`. Matte sheen is this page's own. The others start
// from the shipped presets and list only what this page changes. Every value is
// by eye, unmeasured.
//
// Ownership: the shipped presets are material-finishes/recipe/finishes.ts.
// These stay in this folder and are not part of that recipe.

import type { SurfaceFinish } from '@petepetrash/munari/gpu'
import {
  aluminumBlue, ceramicCeladon, foilCrumpled, foilHolographic, foilOilSlick, glassClear, glassCobalt, glassCrystal, glassFrosted,
  lacquerBlack, lacquerCrimson, paperColdPress, paperKraft, paperOffice, polymerCharcoal, rubberBlack, rubberGrip, rubberSilicone,
  titaniumBrushed, velvetMidnight, waxBeeswax, waxCandle, waxSilicone,
} from '../material-finishes/recipe/finishes'

type Finish = Readonly<SurfaceFinish>

// ── coats and glazes ─────────────────────────────────────────────────────

export const pianoLacquer: Finish = { ...lacquerBlack, lightGain: 1.6 }

export const boxLacquer: Finish = {
  ...lacquerCrimson,
  color: '#861508',
  lightGain: 1.1,
}

export const celadonGlaze: Finish = { ...ceramicCeladon, lightGain: 1.45 }

// ── plastics and rubbers ─────────────────────────────────────────────────

export const matteSheen: Finish = {
  color: '#202020',
  roughness: 0.6,
  specularIntensity: 0.8,
  sheen: { amount: 0.25, color: '#77777a', roughness: 0.6 },
  lightGain: 1.8,
}

export const satinPolymer: Finish = {
  ...polymerCharcoal,
  color: '#303133',
  roughness: 0.42,
  lightGain: 1.2,
}

export const softTouch: Finish = {
  ...rubberBlack,
  color: '#222223',
  roughness: 0.62,
  specularIntensity: 0.4,
  sheen: { amount: 0.6, color: '#7c7d80', roughness: 0.7 },
}

export const gripRubber: Finish = {
  ...rubberGrip,
  color: '#d9531a',
  roughness: 0.72,
  detail: { kind: 'dots', scale: 9, depth: 0.7 },
  lightGain: 1.25,
}

export const cupSilicone: Finish = {
  ...rubberSilicone,
  roughness: 0.55,
  scatter: { amount: 0.2 },
  lightGain: 1.6,
}

export const gelSilicone: Finish = { ...waxSilicone, lightGain: 1.2 }

// ── metals and foils ─────────────────────────────────────────────────────

// The film is a heat tint. With plain brushing the bar looked like steel.
export const brushedTitanium: Finish = {
  ...titaniumBrushed,
  color: '#87827c',
  film: { amount: 0.6, ior: 1.6, thickness: 260, variation: 0.6, scale: 600 },
  lightGain: 1.05,
}

export const anodizedRod: Finish = {
  ...aluminumBlue,
  color: '#3d7ccb',
  roughness: 0.28,
  environment: 'gradient',
  lightGain: 1.4,
}

export const oilSlickFoil: Finish = {
  ...foilOilSlick,
  color: '#abaeb6',
  roughness: 0.22,
  lightGain: 1.7,
  film: { amount: 1, ior: 1.4, thickness: 620, variation: 0.4, scale: 320 },
}

// Fine bands on a pale body, so it reads apart from the oil-slick foil's wide
// ones. A film of one thickness, whose color would follow the bend alone, came
// out gray except at the steepest edges.
export const holographicRoll: Finish = {
  ...foilHolographic,
  color: '#9fa2aa',
  film: { amount: 1, ior: 1.45, thickness: 780, variation: 0.65, scale: 36 },
  lightGain: 1.7,
}

// The facets are in the mesh, so the preset's own crumple is off.
export const kitchenFoil: Finish = {
  ...foilCrumpled,
  color: '#d0d2d4',
  roughness: 0.28,
  detail: null,
  environment: 'gradient',
  lightGain: 2.1,
}

// ── cloth and paper ──────────────────────────────────────────────────────

export const curtainVelvet: Finish = {
  ...velvetMidnight,
  color: '#0a0e26',
  sheen: { amount: 1, color: '#8f9fff', roughness: 0.5 },
  detail: { kind: 'pile', scale: 60, depth: 0.05 },
  lightGain: 3,
}

export const letterPaper: Finish = { ...paperOffice, lightGain: 1.25 }

export const wrappingKraft: Finish = {
  ...paperKraft,
  color: '#b88c5f',
  detail: { kind: 'fiber', scale: 4, depth: 0.05 },
  lightGain: 1.35,
}

export const coldPress: Finish = {
  ...paperColdPress,
  color: '#f4eee0',
  // The fiber detail darkens patches 14 times its scale wide, which read as gray smudges at this depth.
  detail: { kind: 'pile', scale: 7, depth: 0.12 },
  lightGain: 1.35,
}

// ── waxes ────────────────────────────────────────────────────────────────

export const candleWax: Finish = {
  ...waxCandle,
  color: '#eadfc4',
  roughness: 0.26,
  scatter: { amount: 0.4 },
  lightGain: 1.9,
}

export const castBeeswax: Finish = {
  ...waxBeeswax,
  color: '#bb8029',
  lightGain: 1.2,
}

// ── glass ────────────────────────────────────────────────────────────────
//
// A finish counts thickness and bevel in px, so each glass is worked out for a
// piece `width` px wide. At one thickness for every size, a small piece bent
// the print behind it into black blobs. The shares are by eye.
//
// The gradient room lays a white haze over the middle of a clear face, which
// turned the black letters under it gray. The even room lays a quarter of it.

// A dome is a bevel that reaches the middle. One past it folds the face into quarters.
const domeOf = (width: number) => ({ width: Math.floor(width / 2), rimColor: null })

export const opticalCrystalAt = (width: number): Finish => ({
  ...glassCrystal,
  color: '#ffffff',
  transmission: { amount: 1, thickness: 0.16 * width, dispersion: 3 },
  edge: domeOf(width),
  environment: 'even',
})

export const clearTileAt = (width: number): Finish => ({
  ...glassClear,
  color: '#f1f8f5',
  roughness: 0.02,
  transmission: { amount: 1, thickness: 0.077 * width, dispersion: 0 },
  edge: { width: 0.043 * width, rimColor: null },
  environment: 'even',
})

export const cobaltDomeAt = (width: number): Finish => ({
  ...glassCobalt,
  color: '#2c5fd2',
  transmission: { amount: 1, thickness: 0.17 * width, dispersion: 0 },
  edge: domeOf(width),
  environment: 'even',
})

export const etchedPaneAt = (width: number): Finish => ({
  ...glassFrosted,
  roughness: 0.32,
  transmission: { amount: 1, thickness: 0.2 * width, dispersion: 0 },
  edge: { width: 0.04 * width, rimColor: null },
  environment: 'even',
})
