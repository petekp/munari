// The refraction sheet's values — every uniform and texture node the sheet reads.
//
// The law: the frame loop writes `.value` on these nodes and the built
// material keeps sampling the same ones, so the sheet never rebuilds to
// change a number. Every number is a placeholder until the loop writes it.
//
// Ownership: this module owns the node bag and the typed texture sample.
// refractionNodes.ts reads them, refractionMaterial.tsx writes them each
// frame, and refractionTuning.ts owns the numbers.

import * as THREE from 'three'
import type { Node, TextureNode, UniformNode } from 'three/webgpu'
import { texture, uniform } from 'three/tsl'

export type Float = UniformNode<'float', number>
export type Vec2 = UniformNode<'vec2', THREE.Vector2>

/**
 * Everything the sheet reads that is not the Surface's own: the second
 * capture, the field targets, and every tuned number. The frame loop writes
 * `.value` on these; the built material keeps sampling the same nodes.
 */
export interface RefractionValues {
  /** The resident Surface, presented nowhere. */
  readonly incoming: TextureNode
  /** The leaving page's ink mass, box-filtered. */
  readonly ink: TextureNode
  /** That same mass, grown outward into blobs. */
  readonly spread: TextureNode
  /** And the paper grown inward, for their insides. */
  readonly hollow: TextureNode
  /** 0 until its source has published. */
  readonly hasIncoming: Float
  /** One CSS pixel in uv, so px constants are px. */
  readonly texel: Vec2
  /** 1 / spread size, the step the normal measures over. */
  readonly spreadTexel: Vec2
  /** 0..1, the pulse. */
  readonly relief: Float
  /** 0..1, how far the aperture front has swept. */
  readonly transmission: Float
  /** The incoming view's own scale. */
  readonly zoom: Float
  /** 0 straight bilinear, 1 eased at texel boundaries. */
  readonly rounding: Float
  /** Fraction of the bend red and blue differ by. */
  readonly dispersion: Float
  /** Measured ink density of bare paper. */
  readonly apertureFloor: Float
  /** Measured ink density of a dense text block. */
  readonly apertureCeil: Float
  /** How far the ink steers the front. */
  readonly apertureInk: Float
  /** Spreads the front's travel over the page. */
  readonly apertureGamma: Float
  /** How far the front sweeps past both ends. */
  readonly apertureOvershoot: Float
  /** Seam width, in screen pixels. */
  readonly apertureEdge: Float
  /** CSS px over which the bend dies at the rim. */
  readonly bendTaper: Float
  /** How wide the drop's meniscus is. */
  readonly rimPx: Float
  /** How tall the drop stands. */
  readonly heightPx: Float
  /** Refractive index of the glass. */
  readonly ior: Float
  /** CSS px the arriving page moves per unit deviation. */
  readonly refractPx: Float
  /** How much of the room the glass mirrors. */
  readonly reflect: Float
  /** Where the window streak sits, in reflected y. */
  readonly roomBand: Float
  /** How broad that streak is. */
  readonly roomWidth: Float
  /** Weight of the grazing-incidence rim. */
  readonly rim: Float
  /** How tightly the rim hugs the steepest slope. */
  readonly rimPow: Float
  /** How fast the mirror falls off away from grazing. */
  readonly fresPow: Float
}

/**
 * The uniform and texture nodes for one sheet. Every number is rewritten by
 * the frame loop before the sheet draws, so the zeros are placeholders —
 * `zoom` starts at 1 only because it is a divisor.
 */
export function createRefractionValues(
  textures: {
    incoming: THREE.Texture
    ink: THREE.Texture
    spread: THREE.Texture
    hollow: THREE.Texture
  },
  texel: THREE.Vector2,
  spreadTexel: THREE.Vector2,
): RefractionValues {
  return {
    incoming: texture(textures.incoming),
    ink: texture(textures.ink),
    spread: texture(textures.spread),
    hollow: texture(textures.hollow),
    hasIncoming: uniform(0),
    texel: uniform(texel),
    spreadTexel: uniform(spreadTexel),
    relief: uniform(0),
    transmission: uniform(0),
    zoom: uniform(1),
    rounding: uniform(0),
    dispersion: uniform(0),
    apertureFloor: uniform(0),
    apertureCeil: uniform(1),
    apertureInk: uniform(0),
    apertureGamma: uniform(1),
    apertureOvershoot: uniform(0),
    apertureEdge: uniform(0),
    bendTaper: uniform(1),
    rimPx: uniform(0),
    heightPx: uniform(0),
    ior: uniform(1),
    refractPx: uniform(0),
    reflect: uniform(0),
    roomBand: uniform(0),
    roomWidth: uniform(1),
    rim: uniform(0),
    rimPow: uniform(1),
    fresPow: uniform(1),
  }
}

// SAFETY: a texture sample is a vec4; Three's types return a bare Node.
export const sample = (map: TextureNode, at: Node<'vec2'>) => map.sample(at) as Node<'vec4'>
