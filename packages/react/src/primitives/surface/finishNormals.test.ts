import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { refreshFinishNormals } from './finishNormals'
import { deformSurfaceGeometry } from './surfaceDeform'

const plane = () => new THREE.PlaneGeometry(240, 100, 12, 2)
const refresh = (geometry: THREE.BufferGeometry, scale: readonly [number, number, number] = [1, 1, 1]) =>
  refreshFinishNormals({ geometry, matrixWorld: new THREE.Matrix4().makeScale(...scale) })
const normalsOf = (geometry: THREE.BufferGeometry) => Array.from(geometry.getAttribute('normal').array)

function attributeOf(geometry: THREE.BufferGeometry, name: 'position' | 'normal'): THREE.BufferAttribute {
  const attribute = geometry.getAttribute(name)
  if (!(attribute instanceof THREE.BufferAttribute)) throw new Error(`The plane has no ${name} attribute of its own`)
  return attribute
}

function curl(geometry: THREE.BufferGeometry, radius = 80) {
  const position = attributeOf(geometry, 'position')
  for (let i = 0; i < position.count; i++) {
    const angle = (((i % 13) / 12) * 240) / radius
    position.setX(i, radius * Math.sin(angle))
    position.setZ(i, radius * (1 - Math.cos(angle)))
  }
  position.needsUpdate = true
}

describe('refreshFinishNormals', () => {
  it('leaves a flat plane as it was built', () => {
    const geometry = plane()
    expect(refresh(geometry)).toBe(false)
    expect(normalsOf(geometry)).toEqual(normalsOf(plane()))
    expect(attributeOf(geometry, 'normal').version).toBe(0)
  })

  it('turns the normals with a curl, writes them once per bend, and restores them when it flattens', () => {
    const geometry = plane()
    curl(geometry)
    expect(refresh(geometry)).toBe(true)
    const normal = attributeOf(geometry, 'normal')
    for (let i = 0; i < normal.count; i++) {
      const angle = (((i % 13) / 12) * 240) / 80
      expect(normal.getX(i)).toBeCloseTo(-Math.sin(angle), 2)
      expect(normal.getZ(i)).toBeCloseTo(Math.cos(angle), 2)
    }
    const { version } = normal
    expect(refresh(geometry)).toBe(true)
    expect(normal.version).toBe(version)

    const position = attributeOf(geometry, 'position')
    position.copy(attributeOf(plane(), 'position'))
    position.needsUpdate = true
    expect(refresh(geometry)).toBe(false)
    expect(normalsOf(geometry)).toEqual(normalsOf(plane()))
  })

  it('leaves every normal a direction where a fold is sharp', () => {
    const geometry = plane()
    deformSurfaceGeometry(geometry, [240, 100], (x, y) => (x <= 120 ? { x, y } : { x: 120, y, z: x - 120 }))
    expect(refresh(geometry)).toBe(true)
    const normal = geometry.getAttribute('normal')
    for (let i = 0; i < normal.count; i++) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeGreaterThan(0)
  })

  it.each([
    ['before the first draw', false],
    ['after the finish wrote its own', true],
  ])('leaves normals a scene writes %s alone', (_, drawnFirst) => {
    const geometry = plane()
    curl(geometry)
    if (drawnFirst) refresh(geometry)
    geometry.computeVertexNormals()
    const written = normalsOf(geometry)
    expect(refresh(geometry)).toBe(false)
    curl(geometry, 90)
    expect(refresh(geometry)).toBe(false)
    expect(normalsOf(geometry)).toEqual(written)
  })

  it('reads a bend at the size the mesh is drawn', () => {
    const unit = new THREE.PlaneGeometry(1, 1, 12, 2)
    const fold = (geometry: THREE.BufferGeometry, [w, h, d]: readonly [number, number, number]) =>
      deformSurfaceGeometry(geometry, [240 / w, 100 / h], (x, y) => {
        const past = Math.max(x * w - 120, 0)
        return { x: x - (past * (1 - Math.cos(0.5))) / w, y, z: (past * Math.sin(0.5)) / d }
      })
    const smoothnessAtFold = (geometry: THREE.BufferGeometry) => {
      const normal = geometry.getAttribute('normal')
      return Math.hypot(normal.getX(6), normal.getY(6), normal.getZ(6))
    }
    const scale = [240, 100, 600] as const
    fold(unit, scale)
    expect(refresh(unit, scale)).toBe(true)
    expect(smoothnessAtFold(unit)).toBeLessThan(0.01)

    const inPx = plane()
    fold(inPx, [1, 1, 1])
    refresh(inPx)
    const drawn = new THREE.Vector3().fromBufferAttribute(attributeOf(unit, 'normal'), 12).divide(new THREE.Vector3(...scale)).normalize()
    const expected = new THREE.Vector3().fromBufferAttribute(attributeOf(inPx, 'normal'), 12).normalize()
    expect(drawn.distanceTo(expected)).toBeLessThan(1e-4)
  })

  it('leaves a mesh that is no plane alone', () => {
    const geometry = new THREE.SphereGeometry(20, 8, 6)
    const built = normalsOf(geometry)
    expect(refresh(geometry)).toBe(false)
    expect(normalsOf(geometry)).toEqual(built)
  })
})
