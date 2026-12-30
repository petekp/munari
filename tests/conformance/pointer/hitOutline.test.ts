import { describe, expect, it } from 'vitest'
import { flatCardVertices, hitPath, projectedOutline } from '@munari/core'

const box = { width: 200, height: 200 }
const onePixelPerUnit = [0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, -0.001, 0, 0, 0, 0, 1]
const nearCamera = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0]

function grid(columns: number, rows: number, at: (u: number, v: number) => readonly [number, number, number]) {
  const vertices: number[] = []
  const uvs: number[] = []
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const u = column / columns
      const v = 1 - row / rows
      vertices.push(...at(u, v))
      uvs.push(u, v)
    }
  }
  return { vertices, uvs }
}

function takes(vertices: readonly number[], clipFromMesh: readonly number[], uvs?: readonly number[]) {
  const outline = projectedOutline(vertices, clipFromMesh, box, uvs)
  return (x: number, y: number) => outline !== null && hitPath([outline], x, y) !== null
}

describe('the outline a drawn mesh takes the pointer in', () => {
  it('follows the round corners of a flat card, and leaves out the plane past its content', () => {
    const plane = grid(1, 1, (u, v) => [(u - 0.5) * 140, (v - 0.5) * 140, 0])
    const pastContent = plane.uvs.map((uv) => (uv === 0 ? -0.2 : 1.2))
    const card = takes(flatCardVertices(plane.vertices, pastContent, [100, 100], [30, 0, 0, 0]), onePixelPerUnit)
    expect({ centre: card(100, 100), edge: card(149, 100), square: card(148, 52), round: card(53, 53), past: card(155, 100) })
      .toEqual({ centre: true, edge: true, square: true, round: false, past: false })
  })

  it('holds every point of a mesh bent out of its plane, and little past its highest one', () => {
    const wave = (u: number) => 30 * Math.sin(u * Math.PI)
    const bent = grid(40, 40, (u, v) => [(u - 0.5) * 100, (v - 0.5) * 60 + wave(u), 0])
    const mesh = takes(bent.vertices, onePixelPerUnit)
    const missed: string[] = []
    for (let u = 0.02; u < 1; u += 0.02) {
      const x = 100 + (u - 0.5) * 100
      const middle = 100 - wave(u)
      for (const y of [middle - 29.5, middle, middle + 29.5]) if (!mesh(x, y)) missed.push(`${x.toFixed(1)} ${y.toFixed(1)}`)
    }
    expect(missed).toEqual([])
    expect(mesh(100, 39)).toBe(false)
  })

  it('keeps what is seen of a mesh that reaches behind the camera, and nothing of one that is all behind it', () => {
    const floor = (near: number, far: number) => grid(1, 1, (u, v) => [(u - 0.5) * 2, -1, v === 1 ? far : near]).vertices
    expect(takes(floor(2, -4), nearCamera)(100, 180)).toBe(true)
    expect(takes(floor(4, 2), nearCamera)(100, 180)).toBe(false)
  })

  it('takes no more of a plane than the vertices whose uv is on the content', () => {
    const apron = grid(4, 4, (u, v) => [(u - 0.5) * 160, (v - 0.5) * 160, 0])
    const content = apron.uvs.map((uv) => (uv - 0.25) * 2)
    const mesh = takes(apron.vertices, onePixelPerUnit, content)
    expect([mesh(100, 100), mesh(139, 100), mesh(150, 100)]).toEqual([true, true, false])
  })
})
