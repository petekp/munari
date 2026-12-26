// Finish tone map — the Khronos PBR Neutral curve, with a smaller step taken
// off dark colors.
//
// Khronos Neutral subtracts 0.04 linear from every channel, the reflection a
// white room adds to a dielectric, so that a base color shows as authored.
// The studio lighting adds less: a matte black card with no subtraction
// reads 38 of 255 at its center and 31 at its corner, 0.019 and 0.014
// linear (m2, 2026-12-26). Taking 0.04 off crushed near-black colors and
// tinted them blue: #15161a showed as 9, 9, 12, and shows as 22, 22, 24 here.
//
// Ownership: finishNeutralToneMap in packages/cli/src/finishAuthor.ts is the
// same curve for /gpu. The two change together (decisions.md #79).

import type { Node } from 'three/webgpu'
import { float, max, min, mix, select, vec3 } from 'three/tsl'

// The linear step, chosen by eye from 0, 0.013, 0.02 and 0.04. At 0 every
// dark card shows gray.
const REFLECTION = 0.013
// The brightest channel that keeps its color, and Khronos's desaturation.
const COMPRESSION_START = 0.8 - REFLECTION
const DESATURATION = 0.15

/** Maps a lit linear color into 0 to 1, rolling off the highlights. */
export function finishToneMap(color: Node<'vec3'>): Node<'vec3'> {
  const least = min(color.r, min(color.g, color.b))
  const offset = select(
    least.lessThan(2 * REFLECTION),
    least.sub(least.mul(least).div(4 * REFLECTION)),
    float(REFLECTION),
  )
  const base = color.sub(offset)
  const peak = max(base.r, max(base.g, base.b))
  const room = 1 - COMPRESSION_START
  const newPeak = float(1).sub(float(room * room).div(peak.add(room - COMPRESSION_START)))
  const gray = float(1).sub(float(1).div(peak.sub(newPeak).mul(DESATURATION).add(1)))
  return select(peak.lessThan(COMPRESSION_START), base, mix(base.mul(newPeak.div(peak)), vec3(newPeak), gray))
}
