import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { deformSurfaceGeometry } from './surfaceDeform'
import { presentsUnitPlane, registerSurfacePlane } from './surfaceNativeRoute'

const W = 300
const H = 352

describe('the mechanism owns the raycast footguns', () => {
  it('keeps a displaced surface hittable outside its previous bounds', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 1, 1)
    const material = new THREE.MeshBasicMaterial()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.updateMatrixWorld()
    geometry.computeBoundingSphere()
    deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x: x + W * 2, y }))
    const ray = new THREE.Raycaster(new THREE.Vector3(W * 2 + 1, 2, 10), new THREE.Vector3(0, 0, -1))
    const hits = ray.intersectObject(mesh)
    expect(hits).toHaveLength(1)
    expect(hits[0]?.object).toBe(mesh)
    geometry.dispose()
    material.dispose()
  })

  it('marks the position attribute for upload when a vertex moves, and only then', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 3, 5)
    const position = geometry.getAttribute('position')
    if (!(position instanceof THREE.BufferAttribute)) throw new Error('plane lost its attribute')
    const last = position.count - 1
    const pose = (lift: number) => (x: number, y: number, i: number) => ({ x: x + 3, y, z: i === last ? lift : 0 })
    const before = position.version
    deformSurfaceGeometry(geometry, [W, H], pose(0))
    const bent = position.version
    expect(bent).toBeGreaterThan(before)
    deformSurfaceGeometry(geometry, [W, H], pose(0))
    expect(position.version).toBe(bent)
    deformSurfaceGeometry(geometry, [W, H], pose(1e-4))
    expect(position.version).toBeGreaterThan(bent)
    expect(position.getZ(last)).toBeCloseTo(1e-4, 9)
  })

  it('leaves the uv attribute untouched — uv is the source address, not the pose', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 2, 2)
    const fresh = new THREE.PlaneGeometry(W, H, 2, 2)
    deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x: x * 2, y: y * 2 }))
    const a = geometry.getAttribute('uv')
    const b = fresh.getAttribute('uv')
    for (let i = 0; i < a.count; i++) {
      expect(a.getX(i)).toBe(b.getX(i))
      expect(a.getY(i)).toBe(b.getY(i))
    }
  })

  it('refuses a geometry it cannot deform in place', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 1, 1)
    geometry.deleteAttribute('uv')
    expect(() => deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x, y }))).toThrow(
      /plain float32 position and uv/,
    )
  })

  it('retains relay routing when a deformed geometry is registered by a new presenter', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 1, 1)
    const mesh = new THREE.Mesh(geometry)
    registerSurfacePlane(geometry)
    expect(presentsUnitPlane(mesh, false, false)).toBe(true)
    deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x, y, z: 5 }))
    registerSurfacePlane(geometry)
    expect(presentsUnitPlane(mesh, false, false)).toBe(false)
    geometry.dispose()
  })

  it('returns to native eligibility once the helper lays the plane flat, and only for that write', () => {
    const geometry = new THREE.PlaneGeometry(W, H, 2, 2)
    const mesh = new THREE.Mesh(geometry)
    registerSurfacePlane(geometry)
    deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x, y, z: 0.01 }))
    expect(presentsUnitPlane(mesh, false, false)).toBe(false)
    deformSurfaceGeometry(geometry, [W, H], (x, y) => ({ x: x + 0.0005, y }))
    expect(presentsUnitPlane(mesh, false, false)).toBe(true)
    geometry.getAttribute('position').needsUpdate = true
    expect(presentsUnitPlane(mesh, false, false)).toBe(false)
    geometry.dispose()
  })
})
