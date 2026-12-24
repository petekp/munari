// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { drawnCentreOn } from './drawnCentre'
import { meshDrawnCentre } from './surfaceInputTracking'

function boxed(left: number, top: number, width: number, height: number): Element {
  const element = document.createElement('div')
  element.getBoundingClientRect = () => new DOMRect(left, top, width, height)
  return element
}

const canvas = boxed(50, 20, 800, 400)
const root = boxed(-100000, 0, 200, 100)
const inTopRight = boxed(-100000 + 140, 15, 20, 20)
const camera = new THREE.PerspectiveCamera(50, 2, 0.1, 100)
camera.position.z = 5
camera.updateMatrixWorld()

function centreOn(geometry: THREE.PlaneGeometry, pose: THREE.Object3D) {
  pose.updateMatrixWorld()
  const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(pose.matrixWorld)
  const mesh = {
    positions: geometry.getAttribute('position').array,
    uvs: geometry.getAttribute('uv').array,
    indices: geometry.getIndex()?.array ?? null,
  }
  return drawnCentreOn(mesh, clip.elements, canvas, root, inTopRight)
}

function onCanvas(point: THREE.Vector3) {
  const { x, y } = point.project(camera)
  return { x: 50 + ((x + 1) / 2) * 800, y: 20 + ((1 - y) / 2) * 400 }
}

describe('the centre of an element as its Surface is drawn', () => {
  it('follows the pose of a turned card in perspective', () => {
    const pose = new THREE.Object3D()
    pose.position.set(0.5, -0.3, -1)
    pose.rotation.set(0.2, 0.7, 0.1)
    const centre = centreOn(new THREE.PlaneGeometry(2, 1), pose)
    const expected = onCanvas(new THREE.Vector3(0.5, 0.25, 0).applyMatrix4(pose.matrixWorld))
    expect(centre?.x).toBeCloseTo(expected.x, 3)
    expect(centre?.y).toBeCloseTo(expected.y, 3)
  })

  it('follows the vertices of a bent card', () => {
    const geometry = new THREE.PlaneGeometry(2, 1, 4, 4)
    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) position.setZ(i, position.getX(i))
    const centre = centreOn(geometry, new THREE.Object3D())
    const expected = onCanvas(new THREE.Vector3(0.5, 0.25, 0.5))
    expect(centre?.x).toBeCloseTo(expected.x, 3)
    expect(centre?.y).toBeCloseTo(expected.y, 3)
  })

  it('is nowhere on a mesh inside a hidden group', () => {
    const renderer = document.createElement('canvas')
    renderer.getBoundingClientRect = () => canvas.getBoundingClientRect()
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 1))
    const group = new THREE.Group().add(mesh)
    const expected = onCanvas(new THREE.Vector3(0.5, 0.25, 0))
    expect(meshDrawnCentre(inTopRight, root, mesh, renderer, camera)?.x).toBeCloseTo(expected.x, 3)

    group.visible = false
    expect(meshDrawnCentre(inTopRight, root, mesh, renderer, camera)).toBeNull()
  })

  it('is nowhere behind the camera', () => {
    const pose = new THREE.Object3D()
    pose.position.z = 10
    expect(centreOn(new THREE.PlaneGeometry(2, 1), pose)).toBeNull()
  })
})
