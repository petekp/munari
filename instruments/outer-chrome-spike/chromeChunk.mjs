import * as THREE from 'three/webgpu'
import { diffuseColor, float, sRGBTransferOETF, uniform, uv, vec4 } from 'three/tsl'
import { surfaceRadiusMask } from '../../packages/react/src/lib/surfaceRadius'
import { encodedOutput } from '../../packages/react/src/lib/surfaceOutput'

export function chromeMaterial(map, size, radii, padded, pad) {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
  const contentUv = uv().mul(padded).sub(pad).div(size)
  const mask = surfaceRadiusMask(contentUv, size, radii)
  const pa = diffuseColor.a
  const k = mask.div(pa.max(1e-4)).min(1)
  const raw = sRGBTransferOETF(diffuseColor.rgb)
  const xc = sRGBTransferOETF(diffuseColor.rgb.mul(k))
  const xa = pa.mul(float(1).sub(k)).div(float(1).sub(pa.mul(k)).max(1e-4))
  m.outputNode = encodedOutput(vec4(raw.sub(xc.mul(float(1).sub(xa))).max(0), xa))
  m.depthTest = false
  m.depthWrite = false
  return m
}

export function splitBox(padded, box, pad, density) {
  const ctx = box.getContext('2d')
  ctx.clearRect(0, 0, box.width, box.height)
  ctx.drawImage(padded, pad * density, pad * density, box.width, box.height, 0, 0, box.width, box.height)
}

export function chromeMesh(material, width, height) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
  mesh.raycast = () => {}
  return mesh
}

export function outerExtent(style) {
  const outline = style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  let shadow = 0
  for (const layer of style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)) {
    if (layer.includes('inset')) continue
    const n = (layer.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat)
    const [x = 0, y = 0, blur = 0, spread = 0] = n
    shadow = Math.max(shadow, blur * 1.5 + spread + Math.max(Math.abs(x), Math.abs(y)))
  }
  return Math.max(0, outline, shadow)
}
