// The crystal's uniform bag — every number the material reads, as a Three
// uniform node.
//
// Each tuned key is a float uniform of the same name as its `CrystalTuning`
// field, and `writeTuned` copies them across in place.
//
// Ownership: this module owns the uniform bag. crystalSolidNodes.ts and
// crystalNodes.ts read it. crystalMaterial.tsx owns the pose and the uniform
// writes.

import * as THREE from 'three'
import type { UniformNode } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { CrystalTuning } from './crystalTuning'

// ── the uniform bag ────────────────────────────────────────────────────

/** The tuned lengths, angles and optics, each one a float uniform of the same name. */
const TUNED_KEYS = [
  'scalePx', // CSS px per polygon unit
  'roundPx', // how far the outline is pushed out
  'chamferPx', // how far up the axis the point is ground off
  'girdlePx', // how far past sdInner2's zero the girdle is
  'girdleThickPx', // the vertical band at the girdle
  'crownDeg', // the crown facets' angle off the page
  'crownPx', // girdle up to the flat table
  'pavilionDeg', // the pavilion facets' angle off the page
  'pavilionPx', // the keel up to the girdle
  'ior',
  'maxBendPx', // the cap on displacement, both copies
  'dispersion',
  'edgeLight', // how much of the sky the glass shows
  'skyHigh',
  'skyLow',
  'specular', // the sun in that sky, and how tight
  'specularPow',
  'absorbPer100', // Beer's law, per 100px of path
  'shadow',
  'shadowSoftPx',
  'caustic',
  'causticWidthPx',
] as const satisfies readonly (keyof CrystalTuning)[]

export type TunedKey = (typeof TUNED_KEYS)[number]

/** The values the material reads, written in place each frame. */
export interface CrystalValues extends Readonly<Record<TunedKey, UniformNode<'float', number>>> {
  /** The hotspot, sheet px, floating at .z */
  readonly tip: UniformNode<'vec3', THREE.Vector3>
  /** Local -> sheet, built once in crystalLaw.ts */
  readonly rot: UniformNode<'mat3', THREE.Matrix3>
  /** The sheet's size in CSS px */
  readonly sheet: UniformNode<'vec2', THREE.Vector2>
  /** The camera, sheet px */
  readonly eye: UniformNode<'vec3', THREE.Vector3>
  /** The way the light TRAVELS, sheet space */
  readonly lightDir: UniformNode<'vec3', THREE.Vector3>
}

export function createCrystalValues(tune: CrystalTuning, sheetW: number, sheetH: number): CrystalValues {
  return {
    tip: uniform(new THREE.Vector3()),
    rot: uniform(new THREE.Matrix3()),
    sheet: uniform(new THREE.Vector2(sheetW, sheetH)),
    eye: uniform(new THREE.Vector3()),
    lightDir: uniform(new THREE.Vector3(0, 0, -1)),
    scalePx: uniform(tune.scalePx),
    roundPx: uniform(tune.roundPx),
    chamferPx: uniform(tune.chamferPx),
    girdlePx: uniform(tune.girdlePx),
    girdleThickPx: uniform(tune.girdleThickPx),
    crownDeg: uniform(tune.crownDeg),
    crownPx: uniform(tune.crownPx),
    pavilionDeg: uniform(tune.pavilionDeg),
    pavilionPx: uniform(tune.pavilionPx),
    ior: uniform(tune.ior),
    maxBendPx: uniform(tune.maxBendPx),
    dispersion: uniform(tune.dispersion),
    edgeLight: uniform(tune.edgeLight),
    skyHigh: uniform(tune.skyHigh),
    skyLow: uniform(tune.skyLow),
    specular: uniform(tune.specular),
    specularPow: uniform(tune.specularPow),
    absorbPer100: uniform(tune.absorbPer100),
    shadow: uniform(tune.shadow),
    shadowSoftPx: uniform(tune.shadowSoftPx),
    caustic: uniform(tune.caustic),
    causticWidthPx: uniform(tune.causticWidthPx),
  }
}

/** Copy every tuned number into its uniform. */
export function writeTuned(values: CrystalValues, tune: CrystalTuning): void {
  for (const key of TUNED_KEYS) values[key].value = tune[key]
}
