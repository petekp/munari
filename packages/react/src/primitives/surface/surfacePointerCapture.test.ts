import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { capturedUv, type CapturedPlace } from './surfacePointerCapture'

function slab() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial())
  mesh.position.set(0.5, 0, 0)
  mesh.rotation.y = 0.3
  mesh.updateMatrixWorld(true)
  return mesh
}

const rayAt = (mesh: THREE.Mesh, localX: number, localY: number, localZ = 0) => {
  const target = mesh.localToWorld(new THREE.Vector3(localX, localY, localZ))
  const origin = new THREE.Vector3(0, 0, 5)
  return new THREE.Ray(origin, target.sub(origin).normalize())
}

const cast = THREE.Mesh.prototype.raycast

describe('captured pointer place', () => {
  it('reads the uv of a ray that hits the mesh', () => {
    const mesh = slab()
    const last: CapturedPlace = { face: null, uv: null }
    const uv = capturedUv(mesh, rayAt(mesh, 0.5, 0.25), cast, last)
    expect(uv?.u).toBeCloseTo(0.75, 6)
    expect(uv?.v).toBeCloseTo(0.75, 6)
    expect(last.face).not.toBeNull()
  })

  it('continues past the edge on the plane of the last triangle hit', () => {
    const mesh = slab()
    const last: CapturedPlace = { face: null, uv: null }
    capturedUv(mesh, rayAt(mesh, 0.9, 0.1), cast, last)
    const right = capturedUv(mesh, rayAt(mesh, 1.5, 0.1), cast, last)
    expect(right?.u).toBeCloseTo(1.25, 6)
    expect(right?.v).toBeCloseTo(0.6, 6)
    const below = capturedUv(mesh, rayAt(mesh, -0.2, -1), cast, last)
    expect(below?.u).toBeCloseTo(0.4, 6)
    expect(below?.v).toBeCloseTo(-0.5, 6)
  })

  it('has no place for a ray that misses before any hit', () => {
    const mesh = slab()
    expect(capturedUv(mesh, rayAt(mesh, 3, 0), cast, { face: null, uv: null })).toBeNull()
  })

  it('stays at its newest place for a ray pointing away from the plane', () => {
    const mesh = slab()
    const last: CapturedPlace = { face: null, uv: null }
    capturedUv(mesh, rayAt(mesh, 0, 0), cast, last)
    capturedUv(mesh, rayAt(mesh, 1.5, 0), cast, last)
    const away = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, 1))
    const place = capturedUv(mesh, away, cast, last)
    expect(place?.u).toBeCloseTo(1.25)
    expect(place?.v).toBeCloseTo(0.5)
  })

  it('follows a mesh that moves during the press', () => {
    const mesh = slab()
    const last: CapturedPlace = { face: null, uv: null }
    capturedUv(mesh, rayAt(mesh, 0.9, 0), cast, last)
    mesh.position.x += 1
    mesh.updateMatrixWorld(true)
    const uv = capturedUv(mesh, rayAt(mesh, 1.5, 0), cast, last)
    expect(uv?.u).toBeCloseTo(1.25, 6)
    expect(uv?.v).toBeCloseTo(0.5, 6)
  })

  it('continues on the morphed surface the last hit was on', () => {
    const mesh = slab()
    const position = mesh.geometry.getAttribute('position')
    const raised = position.clone()
    for (let i = 0; i < raised.count; i++) raised.setZ(i, 0.5)
    mesh.geometry.morphAttributes.position = [raised]
    mesh.updateMorphTargets()
    mesh.morphTargetInfluences = [1]
    const last: CapturedPlace = { face: null, uv: null }
    capturedUv(mesh, rayAt(mesh, 0.9, 0, 0.5), cast, last)
    const uv = capturedUv(mesh, rayAt(mesh, 1.5, 0, 0.5), cast, last)
    expect(uv?.u).toBeCloseTo(1.25, 6)
    expect(uv?.v).toBeCloseTo(0.5, 6)
  })
})
