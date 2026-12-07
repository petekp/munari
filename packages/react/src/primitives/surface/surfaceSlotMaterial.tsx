// Surface slot material — what a Surface.Mesh's material slot holds when the
// default material does not draw: the caller's material or the Surface's
// finish, and the pad mesh beside it.
//
// The law: a custom or finish material samples the box, uv 0..1, and draws
// nothing of the capture's pad. Where the presenter draws the pad
// (decisions.md #97), the pad mesh draws it as a second mesh under the
// content mesh. It holds the presenter's first draw until its pipeline has
// compiled, so the first frame shows the box and its pad together. Each
// frame it takes the content's visibility, draw order, layers, face side,
// color writes and opacity, so the pair draws as one.
//
// The pad material is imported statically. Behind import() it saved 43 B
// gzip on a page with no outer ink, and only when the chunk took its node
// helpers from the eager side: imported directly by the chunk, they made the
// consumer's bundler split the scene code into ten chunks, 3,617 B more
// (payload entry `surface`, Node 24, 2026-12-07). A load would also have
// held the first frame and could fail.
//
// Ownership: SurfaceMesh renders the slot inside its mesh and decides
// whether the pad is drawn; surfacePadMaterial.ts builds the pad's material.

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { SurfaceMeshProps } from './SurfaceMesh'
import { SurfaceMaterialContext, useSurfaceTextureFor, type SurfaceMaterialValue } from './surfaceContext'
import { useSurfaceCompiled } from './surfaceCompile'
import { DeferredFinishMaterial } from './finishLoader'
import type { SurfaceFinish } from './surfaceFinish'
import { createPadMaterial } from './surfacePadMaterial'

const noRays: THREE.Object3D['raycast'] = () => {}

/** A material that moves its vertices bends the content away from the pad mesh's flat plane. */
function movesVertices(material: THREE.Material): boolean {
  return 'positionNode' in material && material.positionNode != null
}

function PadMesh({ slot }: { readonly slot: SurfaceMaterialValue }) {
  const capture = useSurfaceTextureFor('The pad mesh')
  const [firstCapture] = useState(capture)
  const { size, radii, hold } = slot
  const pad = useMemo(() => createPadMaterial(firstCapture, size, radii), [firstCapture, size, radii])
  useEffect(() => () => pad.material.dispose(), [pad])
  useLayoutEffect(() => pad.show(capture), [pad, capture])

  const [anchor, setAnchor] = useState<THREE.Group | null>(null)
  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  // Built after commit, so its Object3D.id is above the content mesh's: three
  // sorts two blended draws with equal render order and depth by id, and the
  // pad has to draw over the content.
  useLayoutEffect(() => {
    if (!anchor) return
    const created = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), pad.material)
    created.raycast = noRays
    created.visible = false
    anchor.add(created)
    setMesh(created)
    return () => {
      anchor.remove(created)
      created.geometry.dispose()
    }
  }, [anchor, pad])

  const compiled = useSurfaceCompiled(mesh)
  useLayoutEffect(() => (compiled ? undefined : hold()), [compiled, hold])
  const follow = () => {
    const content = anchor?.parent
    if (!mesh || !(content instanceof THREE.Mesh)) return
    const [material] = [content.material].flat()
    if (!(material instanceof THREE.Material)) return
    mesh.visible = compiled && material.visible && !movesVertices(material)
    mesh.renderOrder = content.renderOrder
    mesh.layers.mask = content.layers.mask
    pad.material.side = material.side
    pad.material.colorWrite = material.colorWrite
    pad.material.opacity = material.opacity
  }
  // Before the compile reads the pad material, and again every frame,
  // because a caller can change its material or mesh without re-rendering.
  useLayoutEffect(follow)
  useFrame(follow)
  return <group ref={setAnchor} />
}

/** A Surface with a finish wears it wherever the mesh brings no material. */
export function slotMaterialOf(material: SurfaceMeshProps['material'], finish: SurfaceFinish | null): SurfaceMeshProps['material'] {
  if (material !== undefined || !finish) return material
  return <DeferredFinishMaterial />
}

interface SlotMaterialProps {
  readonly material: NonNullable<SurfaceMeshProps['material']>
  readonly slot: SurfaceMaterialValue
  /** The presenter draws the capture's pad. */
  readonly pad: boolean
}

export function SlotMaterial({ material, slot, pad }: SlotMaterialProps): ReactNode {
  return (
    <SurfaceMaterialContext value={slot}>
      {material instanceof THREE.Material ? <primitive object={material} attach="material" /> : material}
      {pad ? <PadMesh slot={slot} /> : null}
    </SurfaceMaterialContext>
  )
}
