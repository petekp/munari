// Finish uniforms — the values a finish writes before each draw, and the
// layers a finish material is built with.
//
// The law: a value change never moves the material's version, so it never
// changes the material's pipeline; only a change of layers needs a new
// material, because three compiles a lobe only while its node is set
// (finishNodes.ts). A layer's amount is a uniform, never three's own
// `clearcoat`, `sheen` or `anisotropy`: those setters move the version when
// the amount crosses zero, and the side and the reflected environment
// change the pipeline too, so they are layers. An absent layer writes the
// amount that turns it off, so a material that still holds the layer draws
// nothing for it.
//
// The fault, 2026-12-20 (gate:stress-page materials-three, m2): changing a
// tile from aluminum-blue to lacquer-crimson wrote the coat, the anisotropy
// and the still-unbaked environment into the material it replaced, then
// set the new material's environment a frame after it first drew. Three
// pipeline changes inside a second put the mesh under SurfaceCanvas's churn
// rule (decisions.md #81), which drew it with three's blocking pipeline
// build for 2 s: 3 blocking builds in 5 of 6 runs.
//
// Ownership: this module owns the uniforms and the writes; finishNodes.ts
// owns the graph that reads them.

import * as THREE from 'three'
import type { UniformNode } from 'three/webgpu'
import { uniform } from 'three/tsl'

import { createKeySheenUniforms, type KeySheenUniforms } from './finishKeyLight'
import type { FinishPhysicalMaterial } from './finishLightingModel'
import type { FinishValues, SurfaceDetailKind } from './surfaceFinish'

// Film defaults when a finish has none, from glTF's
// KHR_materials_iridescence: IOR 1.3, and 400 nm, the top of its default
// thickness range.
const FILM_IOR = 1.3
const FILM_THICKNESS_NM = 400
const FILM_SCALE_PX = 200
const CRACKLE_SCALE_PX = 40
// Half of it is where the highlight falls to 1/e. Approved by eye on 524 px
// wide cards, 2026-12-25.
export const EDGE_HIGHLIGHT_PX = 128

/** The uniforms a finish's values are written into before each draw. */
export interface FinishUniforms {
  /** Body color, linear light; THREE.Color decodes the hex on write. */
  readonly body: UniformNode<'color', THREE.Color>
  /** Body color at the rim, linear light. */
  readonly rimColor: UniformNode<'color', THREE.Color>
  readonly edgeWidth: UniformNode<'float', number>
  readonly detailScale: UniformNode<'float', number>
  readonly detailDepth: UniformNode<'float', number>
  readonly crackle: UniformNode<'float', number>
  readonly crackleScale: UniformNode<'float', number>
  readonly film: UniformNode<'float', number>
  readonly filmIor: UniformNode<'float', number>
  readonly filmThickness: UniformNode<'float', number>
  readonly filmVariation: UniformNode<'float', number>
  readonly filmScale: UniformNode<'float', number>
  readonly scatter: UniformNode<'float', number>
  readonly transmission: UniformNode<'float', number>
  /** CSS px. */
  readonly thickness: UniformNode<'float', number>
  readonly dispersion: UniformNode<'float', number>
  readonly emission: UniformNode<'float', number>
  /** 1 to shift the body toward `rimColor` over the edge, 0 to keep the body's own color. */
  readonly rimShift: UniformNode<'float', number>
  /** The clear coat's amount, read as three reads `clearcoat`. */
  readonly coat: UniformNode<'float', number>
  /** Sheen color times its amount, linear light, as three's `materialSheen`. */
  readonly sheen: UniformNode<'color', THREE.Color>
  /** The anisotropy vector, as three's `materialAnisotropyVector`: amount times (cos, sin) of the rotation. */
  readonly anisotropy: UniformNode<'vec2', THREE.Vector2>
  readonly key: KeySheenUniforms
  readonly edgeLight: EdgeLightUniforms
}

/** Each strength already carries how far the light has faded in. */
export interface EdgeLightUniforms {
  /** The key light over the card, CSS px from its center, y down. */
  readonly light: UniformNode<'vec2', THREE.Vector2>
  /** The key's `brightness`. */
  readonly power: UniformNode<'float', number>
  /** Linear light. */
  readonly color: UniformNode<'color', THREE.Color>
  readonly line: UniformNode<'float', number>
  readonly outerGlow: UniformNode<'float', number>
  readonly innerGlow: UniformNode<'float', number>
  /** CSS px. */
  readonly highlightLength: UniformNode<'float', number>
}

export function createFinishUniforms(): FinishUniforms {
  return {
    body: uniform(new THREE.Color()),
    rimColor: uniform(new THREE.Color()),
    edgeWidth: uniform(0),
    detailScale: uniform(1),
    detailDepth: uniform(0),
    crackle: uniform(0),
    crackleScale: uniform(CRACKLE_SCALE_PX),
    film: uniform(0),
    filmIor: uniform(FILM_IOR),
    filmThickness: uniform(FILM_THICKNESS_NM),
    filmVariation: uniform(0),
    filmScale: uniform(FILM_SCALE_PX),
    scatter: uniform(0),
    transmission: uniform(0),
    thickness: uniform(0),
    dispersion: uniform(0),
    emission: uniform(0),
    rimShift: uniform(1),
    coat: uniform(0),
    sheen: uniform(new THREE.Color(0, 0, 0)),
    anisotropy: uniform(new THREE.Vector2(0, 0)),
    key: createKeySheenUniforms(),
    edgeLight: {
      light: uniform(new THREE.Vector2()),
      power: uniform(0),
      color: uniform(new THREE.Color(0, 0, 0)),
      line: uniform(0),
      outerGlow: uniform(0),
      innerGlow: uniform(0),
      highlightLength: uniform(EDGE_HIGHLIGHT_PX),
    },
  }
}

/** What a finish material is built with. Two finishes with equal layers share one material shape and pipeline. */
export interface FinishLayers {
  /** `body`: the material paints the body color; `capture`: the capture is the body. */
  readonly body: 'lit-text' | 'unlit-text' | 'capture'
  readonly detail: SurfaceDetailKind | null
  readonly coat: boolean
  readonly sheen: boolean
  readonly anisotropy: boolean
  readonly crackle: boolean
  readonly film: boolean
  readonly scatter: boolean
  readonly transmission: boolean
  readonly edgeLight: boolean
  /** `camera`: the mesh shares the camera's rotation, so the card's frame is view space; `mesh`: rotate by the mesh's model-view. */
  readonly frame: 'camera' | 'mesh'
  readonly side: FinishValues['side']
  readonly environment: FinishValues['environment']
}

export function finishLayersOf(finish: FinishValues, facesCamera: boolean): FinishLayers {
  return {
    frame: facesCamera ? 'camera' : 'mesh',
    body: finish.color === null ? 'capture' : finish.text === 'lit' ? 'lit-text' : 'unlit-text',
    detail: finish.detail?.kind ?? null,
    coat: finish.coat !== null,
    sheen: finish.sheen !== null,
    anisotropy: finish.anisotropy !== null,
    crackle: finish.crackle !== null,
    film: finish.film !== null,
    scatter: finish.scatter !== null,
    transmission: finish.transmission !== null,
    edgeLight: finish.edgeLight !== null,
    side: finish.side,
    environment: finish.environment,
  }
}

export function sameFinishLayers(a: FinishLayers, b: FinishLayers): boolean {
  // SAFETY: both come from finishLayersOf, so their own keys are exactly FinishLayers' keys.
  return (Object.keys(a) as (keyof FinishLayers)[]).every((key) => a[key] === b[key])
}

/** Write a finish's values. No write moves the material's version; layers changing need a new material. */
export function writeFinish(material: FinishPhysicalMaterial, uniforms: FinishUniforms, finish: FinishValues): void {
  writeLobes(material, uniforms, finish)
  writeShape(uniforms, finish)
  if (finish.color !== null) uniforms.body.value.set(finish.color)
  // A capture body has no one color to fall back to at the rim, so its rim
  // keeps the capture unless the finish names a rim color.
  const rimColor = finish.edge.rimColor ?? finish.color
  uniforms.rimShift.value = rimColor === null ? 0 : 1
  if (rimColor !== null) uniforms.rimColor.value.set(rimColor)
  uniforms.emission.value = finish.emissiveIntensity
  material.lightGain.value = finish.lightGain
}

/** three's own lobes. An absent layer writes the amount that turns it off. */
function writeLobes(material: FinishPhysicalMaterial, uniforms: FinishUniforms, { coat, sheen, anisotropy, ...finish }: FinishValues): void {
  material.roughness = finish.roughness
  material.metalness = finish.metalness
  material.ior = finish.ior
  material.specularIntensity = finish.specularIntensity
  uniforms.coat.value = coat?.amount ?? 0
  material.clearcoatRoughness = coat?.roughness ?? 0
  uniforms.sheen.value.set(sheen?.color ?? '#000000').multiplyScalar(sheen?.amount ?? 0)
  material.sheenRoughness = sheen?.roughness ?? 1
  const turn = anisotropy?.rotation ?? 0
  uniforms.anisotropy.value.set(Math.cos(turn), Math.sin(turn)).multiplyScalar(anisotropy?.amount ?? 0)
}

function writeFilm(uniforms: FinishUniforms, film: FinishValues['film']): void {
  uniforms.film.value = film?.amount ?? 0
  uniforms.filmIor.value = film?.ior ?? FILM_IOR
  uniforms.filmThickness.value = film?.thickness ?? FILM_THICKNESS_NM
  uniforms.filmVariation.value = film?.variation ?? 0
  uniforms.filmScale.value = Math.max(film?.scale ?? FILM_SCALE_PX, 1)
}

/** The film, relief, crackle, scatter and transmission that this module's nodes draw. */
function writeShape(uniforms: FinishUniforms, { film, crackle, detail, edge, scatter, transmission }: FinishValues): void {
  writeFilm(uniforms, film)
  uniforms.scatter.value = scatter?.amount ?? 0
  uniforms.transmission.value = Math.min(Math.max(transmission?.amount ?? 0, 0), 1)
  uniforms.thickness.value = Math.max(transmission?.thickness ?? 0, 0)
  uniforms.dispersion.value = Math.max(transmission?.dispersion ?? 0, 0)
  uniforms.edgeWidth.value = edge.width
  uniforms.detailScale.value = Math.max(detail?.scale ?? 1, 0.25)
  uniforms.detailDepth.value = detail?.depth ?? 0
  uniforms.crackle.value = crackle?.amount ?? 0
  uniforms.crackleScale.value = Math.max(crackle?.scale ?? CRACKLE_SCALE_PX, 4)
}
