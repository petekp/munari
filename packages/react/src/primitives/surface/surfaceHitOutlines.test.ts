import * as THREE from 'three'
import { afterEach, expect, it } from 'vitest'
import { hitOutlines } from './surfaceHitOutlines'
import { markSurfaceMesh } from './surfaceOcclusion'

const unmark: Array<() => void> = []

afterEach(() => {
  for (const release of unmark.splice(0)) release()
})

function outlineOf(control: THREE.Mesh) {
  const scene = new THREE.Scene()
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  surface.add(Object.assign(control, { __r3f: { handlers: { onClick: () => {} } } }))
  scene.add(surface)
  const raycaster = new THREE.Raycaster()
  unmark.push(markSurfaceMesh(surface, () => ({ raycaster })))
  const camera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 100)
  camera.position.z = 10
  const state = { camera, raycaster, scene, internal: { interaction: [control] } }
  return () => {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    const [outline = []] = hitOutlines(state, [], { width: 100, height: 100 })
    const xs = outline.filter((_, i) => i % 2 === 0)
    return [Math.min(...xs), Math.max(...xs)].map(Math.round)
  }
}

it('follows a control whose vertices change, and leaves its bounding box to the app', () => {
  const geometry = new THREE.BoxGeometry(10, 10, 10)
  const read = outlineOf(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()))
  expect(read()).toEqual([45, 55])
  geometry.getAttribute('position').applyMatrix4(new THREE.Matrix4().makeTranslation(20, 0, 0)).needsUpdate = true
  expect(read()).toEqual([65, 75])
  expect(geometry.boundingBox).toBeNull()
})

it('follows the instances of a control', () => {
  const buttons = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshBasicMaterial(), 2)
  buttons.setMatrixAt(0, new THREE.Matrix4())
  buttons.setMatrixAt(1, new THREE.Matrix4().makeTranslation(20, 0, 0))
  const read = outlineOf(buttons)
  expect(read()).toEqual([45, 75])
  buttons.setMatrixAt(1, new THREE.Matrix4().makeTranslation(40, 0, 0))
  buttons.instanceMatrix.needsUpdate = true
  expect(read()).toEqual([45, 95])
})
