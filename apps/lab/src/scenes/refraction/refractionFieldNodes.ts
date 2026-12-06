// The ink field passes — the render passes that turn the leaving page into the aperture's ink and spread fields.
//
// The law: these passes draw into targets with no color space, so they write
// raw values, and the sheet reads them back as numbers rather than as colour.
//
// Ownership: this module owns the pass materials and their uniform bags.
// refractionField.tsx owns the targets they draw into and the per-frame
// writes, and refractionNodes.ts reads the fields they fill.

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type TextureNode } from 'three/webgpu'
import { Fn, Loop, clamp, dot, float, length, max, mix, sqrt, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { decodeSurfaceColor } from '@petepetrash/munari'
import { passMaterial } from '@petepetrash/munari/advanced'
import { sample, type Float, type Vec2 } from './refractionValueNodes'

// ── the ink field ───────────────────────────────────────────────────────


/** A field pass: the material, and the values the field hook writes into it. */
export interface FieldPass {
  readonly material: MeshBasicNodeMaterial
  readonly source: TextureNode
  /** An eighth of a field texel, in uv. */
  readonly step: Vec2
  /** 0 how dark the patch is, 1 how busy it is. */
  readonly detail: Float
}

// One box filter, run into a target a sixteenth of the page's size. Sixty-
// four bilinear taps span two field texels, so every source texel under the
// box contributes and the result carries no trace of the line pitch.
//
// A ring or a cross of taps cannot do this job however wide it is spread.
// Measured 2026-08-22: five taps at 16px spacing over 13px lines is point
// sampling a periodic signal, and the "smooth" gradient it returned jumped
// between neighbouring pixels — the arriving page came out as colour noise
// at every bend tried, worse than the sharp gradient it replaced.
export function createFieldPass(placeholder: THREE.Texture): FieldPass {
  const material = passMaterial()
  const source = texture(placeholder)
  const step = uniform(new THREE.Vector2(1, 1))
  const detail = uniform(0)

  const lum = (c: Node<'vec3'>) => dot(c, vec3(0.2126, 0.7152, 0.0722))

  material.outputNode = Fn(() => {
    const at = uv()
    const sum = float(0).toVar()
    const vs = float(0).toVar()
    const vss = float(0).toVar()
    Loop({ type: 'int', start: 0, end: 8 }, { type: 'int', start: 0, end: 8 }, ({ i, j }) => {
      const o = vec2(float(j), float(i)).sub(3.5).mul(2).mul(step)
      const c = decodeSurfaceColor(sample(source, at.add(o)))
      const l = lum(c.rgb).toVar()
      sum.addAssign(float(1).sub(l).mul(c.a))
      // Composited over white, which is what an eye integrates. The source
      // is premultiplied, so its colour is already scaled by alpha and the
      // paper is whatever alpha did not cover (decisions.md #5).
      const v = l.add(float(1).sub(c.a)).toVar()
      vs.addAssign(v)
      vss.addAssign(v.mul(v))
    })
    // Standard deviation across the 64 taps: how much the patch varies rather
    // than how dark it is. Doubled because the busiest a patch can be is half
    // black and half white, which deviates by 0.5.
    const mean = vs.div(64)
    const busy = clamp(sqrt(max(vss.div(64).sub(mean.mul(mean)), 0)).mul(2), 0, 1)
    return vec4(mix(sum.div(64), busy, detail), 0, 0, 1)
  })()

  return { material, source, step, detail }
}

/** A spread pass: the material, and the values the field hook writes into it. */
export interface SpreadPass {
  readonly material: MeshBasicNodeMaterial
  readonly source: TextureNode
  /** Half a texel of THIS pass, in uv. */
  readonly step: Vec2
  /** Subtracted before scaling; 0 after pass 0. */
  readonly floor: Float
  /** 1 / (ceil - floor); 1 after pass 0. */
  readonly scale: Float
  /** Height lost per texel travelled, 1 / passes. */
  readonly decay: Float
  /** 1 on pass 0 of the hollow chain, else 0. */
  readonly invert: Float
}

// One step of the aperture's spread — the ink field, normalised, grown
// outward by one texel and charged for the distance.
//
// A grassfire. Each tap pays `decay` times how far it reaches, and the pass
// keeps the largest survivor, so a point N texels from the nearest ink
// carries that ink's height less N drops: a distance field wearing the ink's
// own values. Charging by the tap's actual length rather than a flat rate is
// what makes the blobs round — a flat rate spreads by the box's own shape
// and grows squares.
//
// The tap at the centre costs nothing, so a blob keeps the full height of
// the mark that made it. That is the property the first two versions of this
// pass both lost. A plain dilation had no distance in it at all and
// saturated the page. Mixing a blur back in to soften the square dragged the
// peaks down instead: measured 2026-08-22 at four passes, the spread topped
// out at 0.40 against a field that should have reached 1, so the aperture
// front spent its whole first half above every pixel on the sheet and then
// opened 42% of it in one step.
//
// The normalisation happens HERE and not in the material, which is what lets
// one decay work for every mark on the page. The figure's border is seven
// times the height of a paragraph; grown raw, a drop that killed a
// paragraph's blob in four passes left the figure's at 0.86 and it flooded
// the sheet. Normalised first, every blob starts at 1 and a decay of
// 1/passes lands every one of them on bare paper at exactly the tuned reach.
// It also buys back the resolution: an 8-bit target held 33 usable levels
// across a raw range of 0.129 and holds 255 across 0..1.
//
// Pass 0 does the normalising and the rest run idempotent, with floor 0 and
// scale 1 — one pair of uniform writes rather than a second program. The
// same switch runs the chain twice: once on the ink and once on its inverse,
// which is what gives a solid mark an inside. `invert` is pass 0's only,
// because after it the field is already whichever of the two it is.
//
// Twenty-five taps at half a texel, so the box is contiguous over the source
// rather than sampling it at intervals — the mistake refractionField.tsx's
// preamble records paying a day for.
export function createSpreadPass(placeholder: THREE.Texture): SpreadPass {
  const material = passMaterial()
  const source = texture(placeholder)
  const step = uniform(new THREE.Vector2(1, 1))
  const floor = uniform(0)
  const scale = uniform(1)
  const decay = uniform(0)
  const invert = uniform(0)

  material.outputNode = Fn(() => {
    const at = uv()
    const best = float(0).toVar()
    Loop({ type: 'int', start: 0, end: 5 }, { type: 'int', start: 0, end: 5 }, ({ i, j }) => {
      const tap = vec2(float(j), float(i)).sub(2).mul(0.5)
      const raw = sample(source, at.add(tap.mul(step).mul(2)).clamp(0, 1)).r
      const height = raw.sub(floor).mul(scale).clamp(0, 1).toVar()
      const v = mix(height, float(1).sub(height), invert)
      best.assign(max(best, v.sub(decay.mul(length(tap)))))
    })
    return vec4(best, 0, 0, 1)
  })()

  return { material, source, step, floor, scale, decay, invert }
}
