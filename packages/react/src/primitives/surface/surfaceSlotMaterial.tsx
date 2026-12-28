// Surface slot material — what a Surface.Mesh's material slot holds when the
// default material does not draw: the caller's material or the Surface's
// finish, and the pad mesh beside it.
//
// The law: a custom or finish material samples the box, uv 0..1, and draws
// nothing of the capture's pad. Where the presenter draws the pad
// (decisions.md #97), the pad mesh draws it as a second mesh, after the
// content mesh and blended over it. It holds the presenter's first draw
// until its pipeline has compiled, so the first frame shows the box and its pad together. Each
// frame it takes the content's visibility, render order, layers, face side
// and depth and stencil tests. Each time the content draws, it takes the
// content's opacity, and it draws nothing in a pass where the presenter
// withholds the content's writes or the content did not draw.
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
import { useFrame, useThree } from '@react-three/fiber'
import { libraryFrame } from '../libraryFrame'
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

function firstMaterial(object: THREE.Object3D | null | undefined): THREE.Material | null {
  if (!(object instanceof THREE.Mesh)) return null
  const material: unknown = Array.isArray(object.material) ? object.material[0] : object.material
  return material instanceof THREE.Material ? material : null
}

function PadMesh({ slot }: { readonly slot: SurfaceMaterialValue }) {
  const capture = useSurfaceTextureFor('The pad mesh')
  const [firstCapture] = useState(capture)
  const reversedDepth = useThree(({ gl }) => 'reversedDepthBuffer' in gl && gl.reversedDepthBuffer === true)
  const { size, radii, carried, holdDraw, beforeDraw } = slot
  const pad = useMemo(
    () => createPadMaterial(firstCapture, size, radii, carried, reversedDepth),
    [firstCapture, size, radii, carried, reversedDepth],
  )
  useEffect(() => () => pad.material.dispose(), [pad])
  useLayoutEffect(() => pad.show(capture), [pad, capture])

  // Not a Group: three sorts by the nearest Group's render order first, and
  // the pad must sort with its content.
  const [anchor, setAnchor] = useState<THREE.Object3D | null>(null)
  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  // Built after commit, so its Object3D.id is above the content mesh's: three
  // sorts two blended draws with equal render order and depth by id, and the
  // pad has to draw over the content.
  useLayoutEffect(() => {
    if (!anchor) return
    const created = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), pad.material)
    created.raycast = noRays
    created.visible = false
    // Its vertices are scaled to the store on the GPU, past the bounds three culls by.
    created.frustumCulled = false
    let contentDrew = false
    // Written on the material that draws, which the compile hold can swap
    // for a built copy. The presenter has just set this pass's writes on
    // the content, and a pass that writes no color draws no pad.
    const releaseDraw = beforeDraw(() => {
      const content = firstMaterial(anchor.parent)
      const drawn = firstMaterial(created)
      if (!content || !drawn) return
      contentDrew = true
      drawn.opacity = content.colorWrite ? content.opacity : 0
    })
    // A pass the content did not draw in (culled, other layers, an override
    // material) draws no pad.
    created.onBeforeRender = () => {
      const drawn = firstMaterial(created)
      if (!contentDrew && drawn) drawn.opacity = 0
    }
    created.onAfterRender = () => {
      contentDrew = false
    }
    anchor.add(created)
    setMesh(created)
    return () => {
      releaseDraw()
      anchor.remove(created)
      created.geometry.dispose()
    }
  }, [anchor, pad, beforeDraw])

  const compiled = useSurfaceCompiled(mesh)
  useLayoutEffect(() => (compiled ? undefined : holdDraw()), [compiled, holdDraw])
  // The state its pipeline is built from, before the compile reads it and
  // again each frame, because a caller can change its material or mesh
  // without re-rendering. The pad tests the content's stencil and writes none.
  const follow = () => {
    const content = anchor?.parent
    const material = firstMaterial(content)
    if (!mesh || !content || !material) return
    mesh.visible = compiled && material.visible && !movesVertices(material)
    mesh.renderOrder = content.renderOrder
    mesh.layers.mask = content.layers.mask
    const own = pad.material
    own.side = material.side
    own.depthTest = material.depthTest
    own.depthFunc = material.depthFunc
    own.stencilWrite = material.stencilWrite
    own.stencilFunc = material.stencilFunc
    own.stencilRef = material.stencilRef
    own.stencilFuncMask = material.stencilFuncMask
    own.stencilWriteMask = 0
  }
  useLayoutEffect(follow)
  useFrame(libraryFrame(follow))
  return <object3D ref={setAnchor} />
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
