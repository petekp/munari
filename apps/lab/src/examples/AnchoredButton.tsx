import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { materialOpacity, uv, vec3, vec4 } from 'three/tsl'
import {
  Surface, applyCornerMask, decodeSurfaceColor, premultipliedOutput,
  useSurfaceAnchorBox, useSurfaceNodes,
} from '@petepetrash/munari'

const ignoreRaycast = () => {}

function ButtonBezel() {
  const box = useSurfaceAnchorBox()
  if (!box) return null
  const width = box.uv.uMax - box.uv.uMin
  const height = box.uv.vMax - box.uv.vMin
  const depth = 0.04
  return (
    <mesh position={[0, 0, -depth / 2]} raycast={ignoreRaycast}>
      <boxGeometry args={[width * 1.08, height * 1.16, depth]} />
      <meshStandardMaterial color="#2148bd" roughness={0.35} />
    </mesh>
  )
}

function CoolTintMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const m = new MeshBasicNodeMaterial({ transparent: true, premultipliedAlpha: true })
    const sample = decodeSurfaceColor(applyCornerMask(surface.map.sample(uv()), surface.radiusMask()))
    const tinted = vec4(sample.rgb.mul(vec3(0.85, 0.95, 1)), sample.a)
    m.outputNode = premultipliedOutput(tinted.mul(materialOpacity))
    return m
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

export function AnchoredButton({ onSave }: { onSave: () => void }) {
  return (
    <Surface.Root inScene>
      <Surface.HTML>
        <div style={{ padding: 12 }}>
          <button type="button" data-munari-anchor="save" onClick={onSave}>Save</button>
        </div>
      </Surface.HTML>
      <Surface.Scene>
        <Surface.Mesh material={<CoolTintMaterial />}>
          <Surface.Anchor name="save"><ButtonBezel /></Surface.Anchor>
        </Surface.Mesh>
      </Surface.Scene>
    </Surface.Root>
  )
}
