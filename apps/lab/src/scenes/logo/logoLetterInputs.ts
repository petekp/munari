// Letter material inputs — the light, uniforms and samplers every
// letter's material is built from (createLetterMaterial, logoNodes).
//
// The law: three builds a node material's shader synchronously, the first
// time that instance is drawn or compiled. A second instance made from new
// nodes builds again, about 10 ms for this one on an M2 MacBook Pro
// (2026-12-08). So each letter's material is made at load, before its
// Surface lifts, and logoPrewarm builds those same instances; the letters
// then find them built.
//
// Ownership: logoNodes turns these inputs into the material,
// useLetterMaterialSets owns the six sets, logoScene hands them out, and
// LetterMaterial writes their values every frame.

import { useEffect, useState } from 'react'
import * as THREE from 'three'
import type { MeshBasicNodeMaterial } from 'three/webgpu'
import { texture as textureNode, uniform, uniformArray } from 'three/tsl'
import { LOGO_DEFAULTS, RIPPLE, WEAVE, lightDir } from './logoLaw'
import { createLetterMaterial, type LetterTextures, type LetterUniforms } from './logoNodes'
import { FIELD_DS, LetterFields } from './logoFields'

// One key light and one studio for the whole word, in WORLD space —
// standing, but no longer fixed: the panel's rig dials aim the key
// (lightDir) and scale the studio's terms, and this default is just
// the dials at rest. The shader lifts each letter's normals into world
// through its quaternion, so a wobbling letter sweeps its reflections
// across the standing light — the cue that reads as substance instead
// of decal.
export const WORLD_LIGHT = new THREE.Vector3(
  ...lightDir(LOGO_DEFAULTS.lightYaw, LOGO_DEFAULTS.lightPitch)
)

/** What the trace sampler holds until the first readback lands: the
 *  committed field's own format, so the swap rebuilds nothing. Nothing
 *  reads it — solid stays zero until a traced outline is fresh. */
export const NO_TRACE = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat)
NO_TRACE.minFilter = THREE.LinearFilter
NO_TRACE.magFilter = THREE.LinearFilter
NO_TRACE.needsUpdate = true

/** The strike buffer, every slot idle. */
function createLetterRipples(): Pick<LetterUniforms, 'ripples' | 'rippleSlots'> {
  const rippleSlots = Array.from({ length: RIPPLE.slots }, () => new THREE.Vector4(0, 0, -1e3, 0))
  const ripples = uniformArray<'vec4'>(rippleSlots, 'vec4').setName('letterRipples')
  return { ripples, rippleSlots }
}

function createLetterUniforms(i: number): LetterUniforms {
  return {
    texel: uniform(new THREE.Vector2(1e-3, 1e-3)),
    texelF: uniform(new THREE.Vector2(1e-2, 1e-2)),
    texelC: uniform(new THREE.Vector2(1e-2, 1e-2)),
    plane: uniform(new THREE.Vector2(1, 1)),
    font: uniform(100),
    shoulder: uniform(0),
    pillowW: uniform(0),
    dome: uniform(0),
    rough: uniform(0.5),
    metal: uniform(0),
    sss: uniform(0),
    crinkle: uniform(0),
    sheen: uniform(0),
    irid: uniform(0),
    glow: uniform(0),
    fx: uniform(0),
    jelly: uniform(0),
    relief: uniform(0),
    meshFrac: uniform(1),
    fieldPx: uniform(new THREE.Vector2(FIELD_DS.fine, FIELD_DS.coarse)),
    slab: uniform(0),
    solid: uniform(0),
    prism: uniform(0),
    materialIndex: uniform(0),
    velDir: uniform(new THREE.Vector2(1, 0)),
    quat: uniform(new THREE.Vector4(0, 0, 0, 1)),
    light: uniform(WORLD_LIGHT.clone()),
    key: uniform(1),
    keySoft: uniform(1),
    fill: uniform(1),
    room: uniform(1),
    front: uniform(1),
    time: uniform(0),
    // The glow pulse's per-letter stagger (fragment only — the weave
    // phases in the shared word frame instead).
    phase: uniform(i * 2.13),
    waveOrigin: uniform(new THREE.Vector2(0, 0)),
    waveK: uniform(new THREE.Vector2(0.05, 0.05)),
    waveW: uniform(new THREE.Vector2(WEAVE.w[0], WEAVE.w[1])),
    waveDir: uniform(new THREE.Vector2(1, 0)),
    ...createLetterRipples(),
    ripK: uniform(new THREE.Vector4(1, 1, 1, 1)),
    ripAmp: uniform(0),
    stretch: uniform(0),
  }
}

/** The letter's samplers: its capture, the committed outline, and its blur
 *  pyramid. The frame write repoints them; their identity is the material's. */
function createLetterTextures(capture: THREE.Texture, fields: LetterFields): LetterTextures {
  return {
    map: textureNode(capture),
    trace: textureNode(NO_TRACE),
    fine: textureNode(fields.fine.texture),
    coarse: textureNode(fields.coarse.texture),
    halo: textureNode(fields.halo.texture),
  }
}

/** One letter's material and the inputs its frame write repoints. */
export interface LetterMaterialSet {
  readonly material: MeshBasicNodeMaterial
  readonly uniforms: LetterUniforms
  readonly textures: LetterTextures
}

/** What the samplers hold before a letter's Surface lifts: a capture in the
 *  format a DOM capture uploads in (decisions.md #5), and fields of the
 *  format the letter's own fields use. */
interface LetterStandIns {
  readonly capture: THREE.Texture
  readonly fields: LetterFields
  dispose(): void
}

function createLetterStandIns(): LetterStandIns {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  // WebGPU copies an external image only from a canvas with a context; a
  // bare canvas logs a CopyExternalImageToTexture warning and uploads nothing.
  canvas.getContext('2d')
  const capture = new THREE.CanvasTexture(canvas)
  capture.colorSpace = THREE.NoColorSpace
  capture.premultiplyAlpha = true
  const fields = new LetterFields(16, 16)
  return {
    capture,
    fields,
    dispose() {
      capture.dispose()
      fields.dispose()
    },
  }
}

function createLetterMaterialSet(i: number, standIns: LetterStandIns): LetterMaterialSet {
  const uniforms = createLetterUniforms(i)
  const textures = createLetterTextures(standIns.capture, standIns.fields)
  const material = createLetterMaterial(textures, uniforms)
  // A letter is a sheet until extrusion turns on (LetterMaterial), and depth
  // writing is part of the pipeline the prewarm builds.
  material.depthWrite = false
  return { material, uniforms, textures }
}

/** One material set per letter, made after mount and disposed on unmount;
 *  null until made. Made in an effect so each set made is the set disposed:
 *  a state initializer runs twice under StrictMode and keeps one result. */
export function useLetterMaterialSets(count: number): readonly LetterMaterialSet[] | null {
  const [sets, setSets] = useState<readonly LetterMaterialSet[] | null>(null)
  useEffect(() => {
    const standIns = createLetterStandIns()
    const made = Array.from({ length: count }, (_, i) => createLetterMaterialSet(i, standIns))
    setSets(made)
    return () => {
      for (const set of made) set.material.dispose()
      standIns.dispose()
    }
  }, [count])
  return sets
}
