// The candidates' shared shading rules and helpers — what every candidate
// material builds on.
//
// Every candidate material samples a DOM capture, so every one of them obeys
// the same rules and states them once:
//
//   PREMULTIPLIED (decisions.md #5). The texture arrives with rgb already
//   scaled by alpha. Adding light is therefore `c.rgb += k * c.a` — an
//   unscaled add lights the transparent margin around a control's corner
//   and draws a square halo where the radius mask just cut one. Fading is
//   `c *= f` on the whole vec4, not on alpha alone.
//
//   THE SILHOUETTE IS THE CONTROL'S, NOT THE EFFECT'S. Anything that
//   displaces geometry is masked to zero at the quad's border. A button
//   whose outline moves stops reading as that button, and every one of
//   these effects is supposed to be something happening TO a component,
//   not instead of it.
//
//   NO pow() BASE TOUCHES 0.0. The GLSL spec defines pow(0, y>0) as 0,
//   but ANGLE compiles pow to exp2(y * log2(x)) and log2(0) delivers NaN,
//   which a premultiplied fragment writes to the framebuffer as solid
//   black. Found 2026-08-20 on a glass strip whose interior plateau put
//   an exactly-0.0 base into pow: it drew an opaque black bar across
//   itself while its rim stayed clean, because only the rim's base was
//   nonzero. Every pow base here is clamped to at least 1e-4.
//
//   OUTPUT GOES THROUGH premultipliedOutput OR encodedOutput (decisions.md
//   #72). SurfaceCanvas converts each fragment's output to the canvas's sRGB
//   by unpremultiplying, encoding and premultiplying; these helpers make
//   that conversion land as WebGL's direct encode did (surfaceOutput.ts has
//   the measurement). The Surface texture is NoColorSpace and sampleAt decodes
//   each sample to linear, so the output needs the encode (without it the candidates' #f2f0e4 panel
//   measured 226,222,198 in Chrome on 2026-08-20). A material that does not
//   fade after the encode returns `premultipliedOutput(c)`. The ones that
//   scale a fade AFTER the encode (premultiplied rgb pushed through the
//   transfer curve at fractional alpha comes out lifted, and the closing
//   coil flashed white) build the canvas-space vec4 and return
//   `encodedOutput(...)` through `fadedAfterEncode`.
//
// The corner mask is applied inside each material rather than inherited: a
// custom material is the one thing Munari cannot cut corners for, because
// only the material knows its own varyings and alpha mode.
//
// Ownership: this module owns the light, the material factory, the sampler
// and the fade helper. Each candidate<Name>Nodes.ts owns its own shading and
// the uniform nodes it reads. The Candidate*.tsx files own the geometry, the
// clocks, and every write to those nodes.

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type TextureNode } from 'three/webgpu'
import { int, sRGBTransferOETF, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { decodeSurfaceColor, encodedOutput } from '@petepetrash/munari'

/** Light direction shared by every candidate, so one hand lit them all. */
const LIGHT: readonly [number, number, number] = [-0.34, 0.52, 0.78]

export const LIGHT_DIR = vec3(LIGHT[0], LIGHT[1], LIGHT[2]).normalize()

export const PI = Math.PI

export function candidateMaterial(options: { depthWrite?: boolean; side?: THREE.Side } = {}): MeshBasicNodeMaterial {
  return new MeshBasicNodeMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: options.depthWrite ?? false,
    side: options.side ?? THREE.FrontSide,
  })
}

// SAFETY: a texture sample is a vec4; Three's types return a bare Node.
export const sampleAt = (map: TextureNode, at: Node<'vec2'>) => decodeSurfaceColor(map.sample(at) as Node<'vec4'>)

/**
 * The capture's border box in texels: the store's size times the box's share
 * of it, `repeat`. The store can hold a pad around the box (decisions.md #97).
 */
export function boxTexels(map: TextureNode): Node<'vec2'> {
  const boxShare = uniform(new THREE.Vector2(1, 1)).onRenderUpdate(() => map.value.repeat)
  // SAFETY: a 2D texture's level size is a uvec2 (WGSL textureDimensions);
  // Three's types return a bare Node.
  return vec2(map.size(int(0)) as Node<'uvec2'>).mul(boxShare)
}

// A fade applied after the sRGB encode, so it scales the canvas-space vec4
// rather than the linear one.
export function fadedAfterEncode(color: Node<'vec4'>, fade: Node<'float'>): Node<'vec4'> {
  // SAFETY: Three declares this TSL function's layout as vec3 to vec3; its
  // published types leave the result untyped.
  const encoded = sRGBTransferOETF(color.rgb) as Node<'vec3'>
  return encodedOutput(vec4(encoded, color.a).mul(fade))
}
