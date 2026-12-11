import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { stubRenderer } from '../../gpu/gpuTestDoubles'
import { createPlaneGeometry, deformGpuGeometry } from '../../gpu/surfacePlane'
import { deformReceipt, deformSurfaceGeometry } from './surfaceDeform'
import type { SurfaceDeformPlace } from './surfaceDeformLaw'

const W = 300
const H = 352

interface DeformablePlane {
  deform(place: SurfaceDeformPlace): void
  position(index: number): readonly [number, number, number]
  readonly vertexCount: number
  flat(): boolean
}

interface Binding {
  plane(columns: number, rows: number): DeformablePlane
}

const threeBinding: Binding = {
  plane(columns, rows) {
    const geometry = new THREE.PlaneGeometry(W, H, columns, rows)
    const position = geometry.getAttribute('position')
    return {
      vertexCount: position.count,
      deform: (place) => { deformSurfaceGeometry(geometry, [W, H], place) },
      position: (i) => [position.getX(i), position.getY(i), position.getZ(i)],
      flat: () => deformReceipt(geometry)?.flat ?? true,
    }
  },
}

const gpuBinding: Binding = {
  plane(columns, rows) {
    const geometry = createPlaneGeometry(stubRenderer().renderer.device, W, H, columns, rows)
    const at = (i: number) => geometry.positions[i] ?? Number.NaN
    return {
      vertexCount: geometry.vertexCount,
      deform: (place) => deformGpuGeometry(geometry, [W, H], place),
      position: (i) => [at(i * 3), at(i * 3 + 1), at(i * 3 + 2)],
      flat: () => !geometry.deformed,
    }
  },
}

describe.each([['three.js', threeBinding], ['/gpu', gpuBinding]] as const)('a %s deform speaks content px', (_name, binding) => {
  it('passes each corner of the box at its content position, origin top-left and y down', () => {
    const seen: Array<[number, number]> = []
    binding.plane(1, 1).deform((x, y) => {
      seen.push([x, y])
      return { x, y }
    })
    expect(seen).toEqual(expect.arrayContaining([[0, 0], [W, 0], [0, H], [W, H]]))
  })

  it('stores a moved content point centred on the box with y up', () => {
    const plane = binding.plane(3, 5)
    const rest = Array.from({ length: plane.vertexCount }, (_, i) => plane.position(i))
    plane.deform((x, y, i) => ({ x: x + 4, y: y + 10, z: i === 0 ? 5 : undefined }))
    rest.forEach(([x, y], i) => {
      const [px, py, pz] = plane.position(i)
      expect(px).toBeCloseTo(x + 4, 4)
      expect(py).toBeCloseTo(y - 10, 4)
      expect(pz).toBe(i === 0 ? 5 : 0)
    })
    expect(plane.position(0)[0]).toBeCloseTo(-W / 2 + 4, 4)
    expect(plane.position(0)[1]).toBeCloseTo(H / 2 - 10, 4)
  })

  it('restores the flat plane with an identity place, and records it flat', () => {
    const plane = binding.plane(3, 5)
    const rest = Array.from({ length: plane.vertexCount }, (_, i) => plane.position(i))
    plane.deform((x, y) => ({ x: x + 40, y: y - 25, z: 7 }))
    expect(plane.flat()).toBe(false)
    plane.deform((x, y) => ({ x, y }))
    expect(plane.flat()).toBe(true)
    rest.forEach(([x, y, z], i) => {
      const [px, py, pz] = plane.position(i)
      expect(px).toBeCloseTo(x, 4)
      expect(py).toBeCloseTo(y, 4)
      expect(pz).toBeCloseTo(z, 4)
    })
  })

  it('records a bend under a thousandth of a pixel as flat, and one past it as bent', () => {
    const plane = binding.plane(2, 2)
    plane.deform((x, y) => ({ x: x + 0.0005, y }))
    expect(plane.flat()).toBe(true)
    plane.deform((x, y) => ({ x, y, z: 0.01 }))
    expect(plane.flat()).toBe(false)
  })
})
