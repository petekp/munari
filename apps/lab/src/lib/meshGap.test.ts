import { describe, expect, it } from 'vitest'
import { MESH_TOLERANCE_PX, cylinderMeshSegments, largestMeshGap, largestTriangleGap, type MeshPlace } from './meshGap'

function roll(radius: number, angle: number, crease: number): MeshPlace {
  const nx = Math.cos(angle)
  const ny = Math.sin(angle)
  return (x, y) => {
    const d = x * nx + y * ny - crease
    if (d <= 0) return { x, y }
    if (d > Math.PI * radius) {
      const back = Math.PI * radius - 2 * d
      return { x: x + back * nx, y: y + back * ny, z: 2 * radius }
    }
    const along = radius * Math.sin(d / radius) - d
    return { x: x + along * nx, y: y + along * ny, z: radius * (1 - Math.cos(d / radius)) }
  }
}

describe('the mesh gap measure', () => {
  it('reads zero for an affine placement and w·h·k/4 for a bilinear one', () => {
    const affine: MeshPlace = (x, y) => ({ x: 3 + 1.5 * x - 0.25 * y, y: 2 * y + 0.5 * x, z: 0.1 * x - y })
    expect(largestMeshGap([120, 80], [3, 4], affine)).toBeCloseTo(0, 9)
    const k = 0.02
    const bilinear: MeshPlace = (x, y) => ({ x: x + k * x * y, y })
    expect(largestMeshGap([120, 80], [3, 4], bilinear)).toBeCloseTo((40 * 20 * k) / 4, 9)
  })

  it('reads the gap inside a triangle curved along all three of its edges', () => {
    const side = 12
    const bowl: MeshPlace = (x, y) => ({ x, y, z: x * x + y * y })
    const corners = [0, 0, side, 0, side / 2, (side * Math.sqrt(3)) / 2]
    expect(largestTriangleGap(corners, [0, 1, 2], bowl)).toBeCloseTo((side * side) / 3, 9)
  })

  it('reads a sagitta of Δ²/8r for a chord across a roll', () => {
    const radius = 50
    const span = 10
    const bend: MeshPlace = (x, y) => ({ x: radius * Math.sin(x / radius), y, z: radius * (1 - Math.cos(x / radius)) })
    const sagitta = radius * (1 - Math.cos(span / (2 * radius)))
    expect(largestMeshGap([span, 4], [1, 1], bend)).toBeCloseTo(sagitta, 3)
  })

  it('reads a rigid panel picked by vertex index as exact', () => {
    const corners = [0, 0, 10, 0, 10, 10, 0, 10, 10, 0, 20, 0, 20, 10, 10, 10]
    const triangles = [0, 3, 2, 0, 2, 1, 4, 7, 6, 4, 6, 5]
    const hinge: MeshPlace = (x, y, vertex) =>
      vertex < 4 ? { x, y } : { x: 10 + (x - 10) * Math.cos(1), y, z: -(x - 10) * Math.sin(1) }
    expect(largestTriangleGap(corners, triangles, hinge)).toBeCloseTo(0, 9)
  })
})

describe('a mesh sized by cylinderMeshSegments', () => {
  it('carries a roll at its minimum radius in any direction within tolerance', () => {
    const size = [300, 220] as const
    for (const radius of [12, 45.6, 90]) {
      const segments = cylinderMeshSegments(size, radius)
      for (const angle of [0, 0.46, Math.PI / 4, 1.2, Math.PI / 2]) {
        expect(largestMeshGap(size, segments, roll(radius, angle, 40))).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
      }
    }
  })

  it('misses that tolerance at half the segments', () => {
    const size = [300, 220] as const
    const [columns, rows] = cylinderMeshSegments(size, 28)
    const coarse = [Math.ceil(columns / 2), Math.ceil(rows / 2)] as const
    expect(largestMeshGap(size, coarse, roll(28, Math.PI / 4, 40))).toBeGreaterThan(MESH_TOLERANCE_PX)
  })
})
