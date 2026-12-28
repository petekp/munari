// Environment levels — how much an environment bake blurs each level of its
// atlas, so a surface reflects the lobe its roughness asks for.
//
// The law: a level holds a GGX lobe of the roughness three's reader looks it
// up at. three's own bake numbers its levels evenly from 0 to 1, but its
// reader does not (PMREMUtils.js roughnessToMip): in a 256 px atlas it reads
// at roughness 0.4 the level that was baked for 0.6 and holds a lobe of 0.31.
// So surfaces reflected the studio's panels too sharply: a reading was off by up
// to 0.34 at roughness 0.11 and 0.25 at 0.4 and above, where the walls are 0.22
// (M5, 2026-12-28, 256 px faces, against sampled lobes).
//
// A level is blurred from one at least three levels sharper, because two GGX
// lobes one after the other do not make a third. From the level just before it,
// as three does, a small bright light came out up to twice as far off. Reading
// between texels blurs too, so the lobe leaves room for that.
//
// The limit: three stores the levels from roughness 0.21 up on 16 px faces,
// and the first level is as sharp as its faces. Decision #135 has how near the
// bake comes at each roughness.
//
// Ownership: environmentBaker.ts runs each bake through this. three writes a
// level's blur into two uniforms just before it draws the level, and offers no
// option for them, so they are written again here. In a three that names them
// otherwise the bake keeps three's blur, and probe:environment-bake fails.

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import type { EnvironmentFaceSize } from './environmentSource'

// The roughness three reads its levels at, from the roughest, for the levels
// on 16 px faces (PMREMUtils.js cubeUV_r0 to cubeUV_r6). The third and fourth
// lie evenly between 0.8 and 0.4.
const SMALL_FACE_ROUGHNESS = [1, 0.8, 2 / 3, 8 / 15, 0.4, 0.305, 0.21]
const SMALL_FACE = 16
// Lobes one after the other add up nearly as this power of their width, which
// is their roughness squared. A texel's own blur counts as a tenth of its
// width. Both are fitted to 400 directions in the studio's three rooms and a
// coloured sky, and checked on 400 others (2026-12-28).
const LOBE_POWER = 1.3
const TEXEL_BLUR = 0.1
const LEVELS_BACK = 3

/** The roughness three's reader looks up level `level` of an atlas at; 0 for the unblurred first one. */
export function levelRoughness(level: number, faceSize: EnvironmentFaceSize): number {
  if (level === 0) return 0
  const firstSmall = Math.log2(faceSize / SMALL_FACE)
  const small = SMALL_FACE_ROUGHNESS.at(firstSmall - level - 1)
  return level >= firstSmall && small !== undefined ? small : Math.sqrt(2 ** level / faceSize) / 1.16
}

interface LevelBlur {
  /** The sharper level that is blurred into this one. */
  readonly from: number
  /** The roughness of the lobe it is blurred by. */
  readonly roughness: number
}

export function levelBlur(level: number, faceSize: EnvironmentFaceSize): LevelBlur {
  const firstSmall = Math.log2(faceSize / SMALL_FACE)
  const from = Math.max(0, Math.min(level - LEVELS_BACK, firstSmall + 1))
  // A face's inner size - 2 texels cover its 90 degrees (environmentBaker.ts).
  const texel = Math.PI / 2 / (Math.max(SMALL_FACE, faceSize / 2 ** level) - 2)
  const wanted = levelRoughness(level, faceSize) ** 2
  const present = levelRoughness(from, faceSize) ** 2
  const added = wanted ** LOBE_POWER - present ** LOBE_POWER - (TEXEL_BLUR * texel) ** LOBE_POWER
  return { from, roughness: Math.sqrt(added ** (1 / LOBE_POWER)) }
}

interface LevelPass {
  readonly roughness: { value: number }
  /** The base-2 logarithm of the read level's face size, or less for a small face. */
  readonly mipInt: { value: number }
}

const isLevelPass = (inputs: Partial<LevelPass> | undefined): inputs is LevelPass =>
  inputs?.roughness !== undefined && inputs.mipInt !== undefined

function levelPassOf(object: THREE.Object3D): LevelPass | null {
  if (!(object instanceof THREE.Mesh) || Array.isArray(object.material) || object.material.name !== 'PMREM_ggx') return null
  // SAFETY: three builds this material's fragment node as a variable around one
  // call, whose only input is its uniforms (PMREMGenerator.js _getGGXShader); every step is optional here.
  const { fragmentNode } = object.material as { fragmentNode?: { node?: { rawInputs?: readonly Partial<LevelPass>[] } } }
  const inputs = fragmentNode?.node?.rawInputs?.[0]
  return isLevelPass(inputs) ? inputs : null
}

/** Runs `draw`, a PMREM bake at `faceSize`, with each level blurred as `levelBlur` says. */
export function withLobeLevels<T>(renderer: WebGPURenderer, faceSize: EnvironmentFaceSize, draw: () => T): T {
  const { render } = renderer
  const sharpest = Math.log2(faceSize)
  renderer.render = function (object, camera) {
    const pass = levelPassOf(object)
    // three copies each level back with a roughness of 0.
    if (pass && pass.roughness.value > 0) {
      // three reads the level just before the one it draws.
      const { from, roughness } = levelBlur(sharpest - pass.mipInt.value + 1, faceSize)
      pass.mipInt.value = sharpest - from
      pass.roughness.value = roughness
    }
    return render.call(this, object, camera)
  }
  try {
    return draw()
  } finally {
    renderer.render = render
  }
}
