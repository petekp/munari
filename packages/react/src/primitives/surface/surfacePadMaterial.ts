// Surface pad material — the material that draws a padded capture's pad
// beside a custom or finish material, which draws the box alone.
//
// The law: the pad mesh adds what the content left of the padded raster P.
// The content draws C = applyCornerMask(P, mask) on the box's plane, where
// the mask counts P's own alpha if the capture carries its corners, so this
// material draws X with alpha Xa = (Pa - Ca) / (1 - Ca) and color
// P - C(1 - Xa). X over C over any background is P over it, so the pair
// composites as the page does. At material opacity o the content draws C·o
// and the page shows P·o, so the weight is taken from those: scaling X after
// it would leave the pair too opaque by Xa·Ca·o(1 - o). C is zero where the
// box's plane covers no pixel center, though the mask still covers half a
// pixel past the edge, and there X is P. Inside the box, away from the corners, X is zero and the
// fragment is discarded. The weight is exact only where the content is that
// masked copy of P. A finish lights its body, so its corner band differs by
// the lighting there.
//
// The fault it carries: the two meshes rasterize their shared edge
// separately, so under motion a translucent apron seams there (dashed gaps,
// shadow edges; outer-chrome spike round 8b). Accepted for custom and finish
// materials (docs/outer-chrome-proposal.md).
//
// Ownership: surfaceSlotMaterial.tsx mounts the pad mesh, orders it after
// the content and holds the first draw; this module builds its material.

import * as THREE from 'three'
import { ALPHA_DISCARD_FLOOR } from '@munari/core'
import { MeshBasicNodeMaterial, type Node, type UniformNode } from 'three/webgpu'
import { Discard, Fn, float, materialOpacity, positionLocal, step, texture as textureNode, uniform, uv, vec3, vec4 } from 'three/tsl'
import { encodedOutput } from '../../lib/surfaceOutput'
import { applyCornerMask, surfaceRadiusMask } from '../../lib/surfaceRadius'

export interface PadMaterial {
  readonly material: MeshBasicNodeMaterial
  /** Sample `capture`, which a resize replaces, and span its store. */
  show(capture: THREE.Texture): void
}

/**
 * The pad's material for a capture whose box the presenter's `size` and
 * `radii` describe. Its plane is the unit quad, scaled to the store.
 */
export function createPadMaterial(
  capture: THREE.Texture,
  size: UniformNode<'vec2', THREE.Vector2>,
  radii: UniformNode<'vec4', THREE.Vector4>,
  carried: UniformNode<'float', number>,
  reversedDepth: boolean,
): PadMaterial {
  const map = textureNode(capture)
  const share = uniform(new THREE.Vector2(1, 1))
  // Coplanar with the content: the offset keeps the corner band from
  // depth-fighting a content material that writes depth. three passes the
  // offset to the GPU's depth bias unchanged, so a reversed depth buffer,
  // where nearer is larger, needs the opposite sign.
  const towardCamera = reversedDepth ? 1 : -1
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    polygonOffset: true,
    polygonOffsetFactor: towardCamera,
    polygonOffsetUnits: towardCamera,
  })
  // An override pass's material would draw the whole store as solid geometry.
  // This one discards every fragment in a pass the content did not draw in.
  material.allowOverride = false
  material.positionNode = vec3(positionLocal.xy.div(share), positionLocal.z)
  // The plane spans the store at the box's share of it; `box` is uv in the
  // box's own 0..1, which the texture transform maps onto the paint (#15).
  const box = uv().sub(0.5).div(share).add(0.5)
  // SAFETY: a texture sample is a vec4; three's types return a bare Node.
  const sample = map.sample(box) as Node<'vec4'>
  const raster = sample.mul(materialOpacity)
  const onPlane = step(0, box.x).mul(step(box.x, 1)).mul(step(0, box.y)).mul(step(box.y, 1))
  const mask = surfaceRadiusMask(box, size, radii).max(carried.mul(sample.a))
  const content = applyCornerMask(raster, mask).mul(onPlane)
  const alpha = raster.a.sub(content.a).div(float(1).sub(content.a).max(1e-4))
  const pad = vec4(raster.rgb.sub(content.rgb.mul(alpha.oneMinus())).max(0), alpha)
  material.opacityNode = Fn(() => {
    Discard(pad.a.max(pad.r).max(pad.g).max(pad.b).lessThan(ALPHA_DISCARD_FLOOR))
    return float(1)
  })()
  material.outputNode = encodedOutput(pad)
  return {
    material,
    show(next) {
      map.value = next
      share.value = next.repeat
    },
  }
}
