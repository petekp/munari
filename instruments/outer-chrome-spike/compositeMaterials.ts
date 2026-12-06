// Outer-chrome spike — the materials the composite page compares: the
// library's content mesh, the chrome passes and the at-rest planes.
// Throwaway: this directory lives only on the outer-chrome-spike branch.
import * as THREE from 'three/webgpu'
import { Discard, Fn, diffuseColor, float, sRGBTransferOETF, uniform, uv, vec4 } from 'three/tsl'
import type { UniformNode } from 'three/webgpu'
import { applyCornerMask, surfaceRadiusMask } from '../../packages/react/src/lib/surfaceRadius'
import { encodedOutput, premultipliedOutput } from '../../packages/react/src/lib/surfaceOutput'

export interface CompositeGeometry {
  size: UniformNode<'vec2', THREE.Vector2>
  radii: UniformNode<'vec4', THREE.Vector4>
  PW: number
  PH: number
  pad: number
  spec: { radius: number }
}

export function compositeMaterials({ size, radii, PW, PH, pad, spec }: CompositeGeometry) {
  function texOf(c: HTMLCanvasElement) {
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.premultiplyAlpha = true
    t.generateMipmaps = false
    t.minFilter = THREE.LinearFilter
    t.anisotropy = 8
    return t
  }

  // Coverage k = min(1, mask / alpha): applyCornerMask's factor. 'lin' scales the
  // linear premultiplied colour by it (the library today); 'enc' scales the
  // encoded colour, as the page composites.
  function contentMaterial(map: THREE.Texture, space: 'lin' | 'enc' | 'encS' = 'lin') {
    const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map })
    const mask = surfaceRadiusMask(uv(), size, radii)
    m.opacityNode = Fn(() => { Discard(applyCornerMask(diffuseColor, mask).a.lessThan(0.004)); return float(1) })()
    const k = mask.div(diffuseColor.a.max(1e-4)).min(1)
    const encoded = space === 'encS' ? diffuseColor.rgb : (sRGBTransferOETF(diffuseColor.rgb) as any)
    m.outputNode = space === 'lin' ? premultipliedOutput(applyCornerMask(diffuseColor, mask)) : encodedOutput(vec4(encoded.mul(k), diffuseColor.a.mul(k)))
    m.alphaToCoverage = spec.radius > 0
    m.depthTest = false; m.depthWrite = false
    return m
  }

  // The chrome pass: the padded raster weighted by one minus the content's
  // coverage, so the box keeps the content mesh's pixels.
  function chromeMaterial(map: THREE.Texture) {
    const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
    const contentUv = uv().mul(uniform(new THREE.Vector2(PW, PH))).sub(uniform(pad)).div(size)
    const mask = surfaceRadiusMask(contentUv, size, radii)
    m.outputNode = premultipliedOutput(diffuseColor.mul(float(1).sub(mask)))
    m.depthTest = false; m.depthWrite = false
    return m
  }

  // The exact chrome pass, drawn after the content: whatever the content drew
  // at a pixel (Xc with alpha Pa·k), the pass adds X so that X over (Xc over B)
  // equals the padded raster P over B for every background B.
  function chromeExact(map: THREE.Texture, content: 'lin' | 'enc' | 'encS') {
    const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
    const contentUv = uv().mul(uniform(new THREE.Vector2(PW, PH))).sub(uniform(pad)).div(size)
    const mask = surfaceRadiusMask(contentUv, size, radii)
    const pa = diffuseColor.a
    const k = mask.div(pa.max(1e-4)).min(1)
    const raw = content === 'encS' ? diffuseColor.rgb : (sRGBTransferOETF(diffuseColor.rgb) as any)
    const xc = content !== 'lin' ? raw.mul(k) : (sRGBTransferOETF(diffuseColor.rgb.mul(k)) as any)
    const xa = pa.mul(float(1).sub(k)).div(float(1).sub(pa.mul(k)).max(1e-4))
    m.outputNode = encodedOutput(vec4(raw.sub(xc.mul(float(1).sub(xa))).max(0), xa))
    m.depthTest = false; m.depthWrite = false
    return m
  }

  // The at-rest plane: the padded raster as one premultiplied blend, no mask.
  function planeMaterial(map: THREE.Texture) {
    const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
    m.outputNode = premultipliedOutput(diffuseColor)
    m.depthTest = false; m.depthWrite = false
    return m
  }

  // The plane sampled without sRGB decoding, so the bilinear filter mixes the
  // encoded premultiplied texels, as the compositor does.
  function planeEncMaterial(map: THREE.Texture) {
    const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
    m.outputNode = encodedOutput(diffuseColor)
    m.depthTest = false; m.depthWrite = false
    return m
  }

  return { texOf, contentMaterial, chromeMaterial, chromeExact, planeMaterial, planeEncMaterial }
}
