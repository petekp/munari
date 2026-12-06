// The rolled-sheet candidate's node material — a sheet lit by what the CPU
// winding hands it.
//
// Shading obeys the rules in candidateShadingNodes.ts, and a fade is applied
// after the sRGB encode (encodedOutput).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateUnroll.tsx and CandidateDelete.tsx own the winding, the geometry,
// the clocks and every write to those nodes.

import * as THREE from 'three'
import { type UniformNode } from 'three/webgpu'
import { Fn, dot, float, frontFacing, max, mix, normalViewGeometry, normalize, pow, uniform, uv, vec4 } from 'three/tsl'
import { applyCornerMask, encodeSurfaceColor, encodedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { LIGHT_DIR, candidateMaterial, sampleAt } from './candidateShadingNodes'

/** The lab's paper stock, for the back of a rolled sheet. */
const PAPER = uniform(new THREE.Color('#e6e3d4'))

// ── 3 & 7b. the rolled sheet ─────────────────────────────────────────────
//
// Shared by the dropdown that unrolls and the peel-away delete. The winding
// happens on the CPU (candidateCurlLaw.ts) rather than here, for the reason
// the fisheye scene is named after: three raycasts CPU geometry, so a
// vertex-shader-only warp bends the pixels and leaves the hit test on the
// flat sheet — a menu row that responds where it USED to be. Vertices move,
// normals come with them, and the material only lights what it is given.

export interface SheetValues {
  readonly shade: UniformNode<'float', number>
  /** The tuck fade. A caller that animates it passes its own node. */
  readonly opacity: UniformNode<'float', number>
}

export function createSheetMaterial(
  surface: SurfaceNodes,
  shade: number,
  opacity: UniformNode<'float', number> = uniform(1),
) {
  const values: SheetValues = { shade: uniform(shade), opacity }
  // Depth is the only occlusion between the turns of the roll: the sheet
  // overlaps itself three layers deep when wound (the peel's ~7 plies blend
  // into one grey brick), and without the depth buffer every wound row's
  // text blends into one garble on the coil's face (2026-08-20). The cost is
  // the usual transparent-writer artifact, confined to the corner-radius
  // pixels.
  const material = candidateMaterial({ depthWrite: true, side: THREE.DoubleSide })
  const at = uv()
  material.outputNode = Fn(() => {
    const facing = normalize(normalViewGeometry)
    const n = frontFacing.select(facing, facing.negate()).toVar()
    const lambert = max(dot(n, LIGHT_DIR), 0)
    const shade = mix(float(1).sub(values.shade), 1, lambert).toVar()
    // Sampled for both faces: a texture sample under the non-uniform
    // front-facing branch is not valid in WGSL.
    const c = sampleAt(surface.map, at).toVar()
    // A specular streak along the roll: the only cue that separates a
    // cylinder from a gradient.
    const spec = pow(max(dot(n, LIGHT_DIR), 1e-4), 24)
    const front = applyCornerMask(
      encodeSurfaceColor(vec4(c.rgb.mul(shade).add(spec.mul(0.3).mul(c.a)), c.a)),
      surface.radiusMask(),
    )
    // The far side of a roll is the back of the sheet. Showing the
    // capture there would mirror the menu's own text onto the underside,
    // which is the single loudest way to say "this is a texture on a
    // cylinder" instead of "this is paper".
    const back = encodeSurfaceColor(vec4(PAPER.mul(shade), 1))
    // The tuck fade scales AFTER the encode, so the closing coil fades
    // behind the trigger instead of flashing white.
    return encodedOutput(frontFacing.select(front, back).mul(values.opacity))
  })()
  // Browser probes read the live uniform values and the capture from the mesh.
  material.userData.sheet = values
  material.userData.sheetMap = surface.map
  return { material, values }
}
