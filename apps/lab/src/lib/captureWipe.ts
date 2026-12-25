// Capture wipe — the GPU resources that wipe one capture over another on a card's box.
//
// The atlas holds the outgoing capture in its left half and the incoming one in
// its right. The effect that owns the wipe fills the halves, then writes `rect`
// (clip space), `progress` from 0 to 1, and `inset`, the half texel of the atlas
// that keeps one half from sampling the other. It calls `dispose` on unmount.

import { HalfFloatType, PlaneGeometry, RenderTarget, Vector4 } from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { mix, positionGeometry, smoothstep, texture, uniform, uv, vec2, vec4 } from 'three/tsl'
import { createCaptureCopy } from './captureCopy'

export function createCaptureWipe() {
  const atlas = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  const copy = createCaptureCopy()
  const geometry = new PlaneGeometry()
  const material = new MeshBasicNodeMaterial({ depthWrite: false, depthTest: false, toneMapped: false })
  const rect = uniform(new Vector4())
  const progress = uniform(0)
  const inset = uniform(0.25)
  const map = texture(atlas.texture)
  const tile = vec2(uv().x.mul(0.5).clamp(inset, inset.oneMinus().sub(0.5)), uv().y)
  const before = map.sample(tile)
  const after = map.sample(tile.add(vec2(0.5, 0)))
  const edge = progress.mul(1.2).sub(uv().x)
  material.outputNode = mix(before, after, smoothstep(0.02, 0.16, edge))
  material.vertexNode = vec4(positionGeometry.xy.mul(rect.zw).add(rect.xy), 0.5, 1)
  const dispose = () => {
    atlas.dispose()
    copy.dispose()
    geometry.dispose()
    material.dispose()
  }
  return { atlas, copy, geometry, material, rect, progress, inset, dispose }
}
