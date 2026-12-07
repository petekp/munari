// Surface pad mesh — the second draw that shows a padded capture's pad
// beside a custom or finish material, which draws the box alone.
//
// The law: the pad mesh adds what the content left of the padded raster P.
// The content draws C = applyCornerMask(P, mask) inside the box, so this mesh
// draws X with alpha Xa = (Pa - Ca) / (1 - Ca) and color P - C(1 - Xa). X
// over C over any background is P over it, so the pair composites as the
// page does. Outside the box C is zero and X is P. Inside it, away from the
// corners, X is zero and the fragment is discarded. The weight is exact only
// where the content is that masked copy of P. A finish lights its body, so
// its corner band differs by the lighting there.
//
// The fault it carries: the two meshes rasterize their shared edge
// separately, so under motion a translucent apron seams there (dashed gaps,
// shadow edges; outer-chrome spike round 8b). Accepted for custom and finish
// materials (docs/outer-chrome-proposal.md).
//
// Ownership: SurfaceMesh decides when the pad is drawn (surfacePadDraw.ts)
// and mounts this in the material slot; this module owns the mesh and its
// material. It loads with import() (surfaceSlotMaterial.tsx).

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { Discard, Fn, float, positionLocal, texture as textureNode, uniform, uv, vec3, vec4 } from 'three/tsl'
import { encodedOutput } from '../../lib/surfaceOutput'
import { applyCornerMask, surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useSurfaceCompiled } from './surfaceCompile'
import { useSurfaceTextureFor } from './surfaceContext'
import { useMaterialSlot } from './surfaceMaterials'

const noRays: THREE.Object3D['raycast'] = () => {}

/** A material that moves its vertices bends the content away from this flat mesh. */
function movesVertices(material: THREE.Material | THREE.Material[]): boolean {
  return [material].flat().some((entry) => 'positionNode' in entry && entry.positionNode != null)
}

/**
 * The pad of the capture, drawn over the content mesh it is a child of. It
 * holds the presenter's first draw until its own pipeline is built, so the
 * first frame shows the box and its pad together.
 */
export function SurfacePadMesh() {
  const slot = useMaterialSlot('The pad mesh')
  const capture = useSurfaceTextureFor('The pad mesh')
  // Sampled at the mesh UV with no texture transform: this plane spans the
  // whole store, where the content's samples select the box.
  const [nodes] = useState(() => ({ map: textureNode(capture, uv()), share: uniform(new THREE.Vector2(1, 1)) }))
  const { size, radii, hold } = slot
  const material = useMemo(() => {
    const { map, share } = nodes
    const created = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true })
    created.positionNode = vec3(positionLocal.xy.div(share), positionLocal.z)
    // SAFETY: a texture sample is a vec4; three's types return a bare Node.
    const raster = map.sample(uv()) as Node<'vec4'>
    const box = uv().sub(0.5).div(share).add(0.5)
    const content = applyCornerMask(raster, surfaceRadiusMask(box, size, radii))
    const alpha = raster.a.sub(content.a).div(float(1).sub(content.a).max(1e-4))
    const pad = vec4(raster.rgb.sub(content.rgb.mul(alpha.oneMinus())).max(0), alpha)
    created.opacityNode = Fn(() => {
      Discard(pad.a.max(pad.r).max(pad.g).max(pad.b).lessThan(0.004))
      return float(1)
    })()
    created.outputNode = encodedOutput(pad)
    return created
  }, [nodes, size, radii])
  useEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    nodes.map.value = capture
    nodes.share.value = capture.repeat
  }, [nodes, capture])

  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  const compiled = useSurfaceCompiled(mesh)
  useLayoutEffect(() => (compiled ? undefined : hold()), [compiled, hold])
  // After every commit, because the content's material and render order are
  // its caller's props and change with a re-render.
  useLayoutEffect(() => {
    const content = mesh?.parent
    if (!mesh || !(content instanceof THREE.Mesh)) return
    mesh.visible = compiled && !movesVertices(content.material)
    mesh.renderOrder = content.renderOrder
  })
  return (
    <mesh ref={setMesh} raycast={noRays} visible={false}>
      <planeGeometry args={[1, 1]} />
      <primitive object={material} attach="material" />
    </mesh>
  )
}
