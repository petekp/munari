// Surface hit outlines — where the Surfaces and controls of a three.js canvas take
// the pointer, for the hit area that takes it in the canvas's place.
//
// The law: the outline is wide enough for every ray the hit region
// (surfaceHitRegion.ts) could take. It leaves out what only a ray can answer: a
// hole in the content of a `pointerEvents="content"` Surface, and a scene mesh in
// front of it. The canvas still takes the pointer's next event there. It also leaves
// out morph targets, bones and an authored raycast. The pointer is then on a Surface
// outside every outline, and the whole canvas takes it.
//
// Ownership: useSurfacePointerRegion registers each Surface mesh.
// CanvasPointerGate asks for the outlines, and core/pointer/hitOutline.ts draws them.

import * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import { boxVertices, flatCardVertices, outlineFor, projectedOutline, type CanvasBox, type HitOutline } from '@munari/core'
import type { SurfaceHitRegionState } from './surfaceHitRegion'
import { controlMeshes, type ControlScene } from './surfaceOcclusion'
import { flatPlane } from './surfaceRasterAlignment'

type OutlinedSurface = Pick<SurfaceHitRegionState, 'hears' | 'riding' | 'pointerEvents' | 'radii' | 'size'>

const outlined = new WeakMap<THREE.Object3D, OutlinedSurface>()

export function registerOutline(mesh: THREE.Object3D, surface: OutlinedSurface): () => void {
  outlined.set(mesh, surface)
  return () => {
    if (outlined.get(mesh) === surface) outlined.delete(mesh)
  }
}

const _clip = new THREE.Matrix4()

/** The attribute if its array runs from one vertex straight to the next, or null. */
const packed = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined) =>
  attribute instanceof THREE.BufferAttribute && !attribute.normalized ? attribute : null

interface Shape {
  /** What the vertices follow from. */
  readonly key: readonly unknown[]
  readonly vertices: () => ArrayLike<number>
}

function surfaceShape(mesh: THREE.Mesh, surface: OutlinedSurface): Shape | null {
  const positions = packed(mesh.geometry.getAttribute('position'))
  const uvs = packed(mesh.geometry.getAttribute('uv'))
  if (!positions) return null
  const key = [positions, positions.version]
  if (!uvs || !flatPlane(mesh)) return { key, vertices: () => positions.array }
  const size = surface.size()
  const radii = surface.radii()
  return { key: [...key, uvs, uvs.version, ...size, ...radii], vertices: () => flatCardVertices(positions.array, uvs.array, size, radii) }
}

const boxes = new WeakMap<WeakKey, { readonly key: readonly unknown[]; readonly box: THREE.Box3 }>()

// three reads `geometry.boundingBox` in its own raycast once something has filled it, and an app that changes the
// vertices may not update it. So these boxes are kept here.
function boxFor(owner: WeakKey, key: readonly unknown[], make: () => THREE.Box3): THREE.Box3 {
  const last = boxes.get(owner)
  if (last?.key.every((value, i) => value === key[i])) return last.box
  const box = make()
  boxes.set(owner, { key, box })
  return box
}

const _instance = new THREE.Matrix4()
const _vertex = new THREE.Vector3()

function controlShape(mesh: THREE.Mesh): Shape | null {
  const position = mesh.geometry.getAttribute('position')
  if (!position) return null
  const { version } = position instanceof THREE.InterleavedBufferAttribute ? position.data : position
  let box = boxFor(mesh.geometry, [position, version], () => {
    const all = new THREE.Box3()
    for (let i = 0; i < position.count; i++) all.expandByPoint(_vertex.fromBufferAttribute(position, i))
    return all
  })
  if (mesh instanceof THREE.InstancedMesh) {
    const one = box
    box = boxFor(mesh, [one, mesh.instanceMatrix, mesh.instanceMatrix.version, mesh.count], () => {
      const all = new THREE.Box3()
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, _instance)
        all.union(one.clone().applyMatrix4(_instance))
      }
      return all
    })
  }
  if (box.isEmpty()) return null
  const min = box.min.toArray()
  const max = box.max.toArray()
  return { key: [...min, ...max], vertices: () => boxVertices(min, max) }
}

/** The outline of each of `surfaces` that hears through the canvas, and of each control, on the poses their matrices hold now. */
export function hitOutlines(state: Pick<RootState, 'camera'> & ControlScene, surfaces: readonly THREE.Object3D[], box: CanvasBox): HitOutline[] {
  const { camera } = state
  const outlines: HitOutline[] = []
  const add = (mesh: THREE.Mesh, shape: Shape | null) => {
    if (!shape) return
    const { elements } = _clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld)
    const key = [box.width, box.height, ...elements, ...shape.key]
    const outline = outlineFor(mesh, key, () => projectedOutline(shape.vertices(), elements, box))
    if (outline) outlines.push(outline)
  }
  for (const mesh of surfaces) {
    const surface = outlined.get(mesh)
    const hearsHere = surface?.hears() === true && !surface.riding() && surface.pointerEvents() !== 'none'
    if (hearsHere && mesh instanceof THREE.Mesh) add(mesh, surfaceShape(mesh, surface))
  }
  for (const mesh of controlMeshes(state)) add(mesh, controlShape(mesh))
  return outlines
}