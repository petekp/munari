import { describe, expect, it } from 'vitest'
import {
  buildShapeDeform,
  docToShapeSurfaceUv,
  hitTestShape,
  inverseOnDisc,
  isStarConvex,
  polygonVerticesFor,
  shapeKernelCenter,
  shapeSvgPath,
} from './paintShapeLaw'
import type { PaintShape, ShapeKind, ShapeProfile } from './paintTypes'

const ALL_KINDS: readonly ShapeKind[] = [
  'rectangle',
  'rounded-rect',
  'ellipse',
  'triangle',
  'diamond',
  'pentagon',
  'hexagon',
  'star',
  'arrow',
  'heart',
  'polygon',
]

const ALL_PROFILES: readonly ShapeProfile[] = ['flat', 'slab', 'pillow', 'dish', 'crumpled']

function makeShape(overrides: Partial<PaintShape> = {}): PaintShape {
  return {
    id: 's1',
    kind: 'rectangle',
    x: 100,
    y: 100,
    width: 180,
    height: 120,
    rotation: 0,
    color: '#b81d24',
    rimColor: '#000000',
    strokeWidth: 2,
    fillMode: 'solid',
    material: 'lacquer-gloss',
    profile: 'slab',
    elevation: 20,
    thickness: 18,
    shadowOpacity: 0.3,
    shadowBlur: 14,
    edgeLight: false,
    hoverTilt: true,
    ...overrides,
  }
}

describe('paintShapeLaw', () => {
  it('produces finite, bounded vertices for every shape kind × profile at normal and tiny sizes', () => {
    for (const kind of ALL_KINDS) {
      for (const profile of ALL_PROFILES) {
        for (const [w, h] of [[180, 120], [10, 10]] as const) {
          const shape = makeShape({ kind, profile, width: w, height: h })
          const deform = buildShapeDeform(shape, w, h, 1)
          if (!deform) continue
          const samples = [0, 0.25, 0.5, 0.75, 1]
          let idx = 0
          for (const sy of samples) {
            for (const sx of samples) {
              const p = deform(sx * w, sy * h, idx++)
              expect(Number.isFinite(p.x), `${kind}/${profile}/${w}x${h} x`).toBe(true)
              expect(Number.isFinite(p.y), `${kind}/${profile}/${w}x${h} y`).toBe(true)
              expect(Number.isFinite(p.z ?? 0), `${kind}/${profile}/${w}x${h} z`).toBe(true)
              expect(p.x).toBeGreaterThanOrEqual(-0.01)
              expect(p.x).toBeLessThanOrEqual(w + 0.01)
              expect(p.y).toBeGreaterThanOrEqual(-0.01)
              expect(p.y).toBeLessThanOrEqual(h + 0.01)
              expect(p.z ?? 0).toBeGreaterThanOrEqual(-0.01)
              expect(p.z ?? 0).toBeLessThanOrEqual(Math.min(w, h) * 0.5)
            }
          }
        }
      }
    }
  })

  it('distinguishes star-convex polygons from self-intersecting contours', () => {
    expect(isStarConvex(polygonVerticesFor('triangle'))).toBe(true)
    expect(isStarConvex(polygonVerticesFor('star'))).toBe(true)
    expect(isStarConvex(polygonVerticesFor('arrow'), shapeKernelCenter('arrow', polygonVerticesFor('arrow')))).toBe(true)
    expect(isStarConvex(polygonVerticesFor('heart'))).toBe(true)

    // Bowtie self-intersection must fail star-convexity and trigger SVG fallback.
    const bowtie = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.9, y: 0.1 },
      { x: 0.1, y: 0.9 },
    ]
    expect(isStarConvex(bowtie)).toBe(false)
    expect(buildShapeDeform(makeShape({ kind: 'polygon', polygonPoints: bowtie }), 120, 120, 1)).toBeNull()
  })

  it('hit-tests ellipses, stars, and rotated boxes accurately', () => {
    const ellipse = makeShape({ kind: 'ellipse', x: 0, y: 0, width: 100, height: 100 })
    expect(hitTestShape(ellipse, 50, 50)).toBe(true)
    expect(hitTestShape(ellipse, 5, 5)).toBe(false)

    const star = makeShape({ kind: 'star', x: 0, y: 0, width: 100, height: 100 })
    expect(hitTestShape(star, 50, 50)).toBe(true)
    // Outer top point of the star is near (50, 2); bottom-left corner (4, 4) is outside.
    expect(hitTestShape(star, 50, 6)).toBe(true)
    expect(hitTestShape(star, 4, 4)).toBe(false)

    const rectRot = makeShape({
      kind: 'rectangle',
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      rotation: Math.PI / 2,
    })
    expect(hitTestShape(rectRot, 50, 50)).toBe(true)
    expect(hitTestShape(rectRot, 80, 10)).toBe(false)
  })

  it('round-trips forward deform and inverse UV mapping within 0.5px across shapes', () => {
    const kinds: readonly ShapeKind[] = ['rectangle', 'rounded-rect', 'ellipse', 'triangle', 'diamond', 'star', 'arrow', 'heart']
    for (const kind of kinds) {
      const shape = makeShape({ kind, x: 50, y: 40, width: 160, height: 120, profile: 'slab' })
      const deform = buildShapeDeform(shape, shape.width, shape.height, 1)
      expect(deform, kind).not.toBeNull()
      if (!deform) continue
      const uvs = [
        [0.5, 0.5],
        [0.35, 0.42],
        [0.62, 0.55],
        [0.45, 0.65],
      ] as const
      for (const [u, v] of uvs) {
        const pt = deform(u * shape.width, v * shape.height, 0)
        const docX = shape.x + pt.x
        const docY = shape.y + pt.y
        const back = docToShapeSurfaceUv(shape, docX, docY)
        expect(back, `${kind} @ (${u},${v})`).not.toBeNull()
        if (!back) continue
        const rePt = deform(back.x * shape.width, back.y * shape.height, 0)
        expect(Math.hypot(rePt.x - pt.x, rePt.y - pt.y), `${kind} round-trip`).toBeLessThan(0.5)
      }
    }
    const [ix, iy] = inverseOnDisc(0, 1)
    expect(Math.abs(ix)).toBeLessThan(0.01)
    expect(Math.abs(iy - 1)).toBeLessThan(0.01)
  })

  it('unprojects perspective parallax when hitting elevated shapes away from canvas center', () => {
    const elevated = makeShape({ kind: 'ellipse', x: 520, y: 120, width: 120, height: 120, elevation: 40 })
    const view = { docWidth: 720, docHeight: 480, zoom: 1, fovDeg: 34 }
    const uvFlat = docToShapeSurfaceUv(elevated, 580, 180)
    const uvPersp = docToShapeSurfaceUv(elevated, 580, 180, view)
    expect(uvFlat).not.toBeNull()
    expect(uvPersp).not.toBeNull()
    if (uvFlat && uvPersp) {
      // Elevated shape in the upper-right shifts outward visually, so screen center maps slightly left/down in local UV.
      expect(uvPersp.x).toBeLessThan(uvFlat.x)
      expect(uvPersp.y).toBeGreaterThan(uvFlat.y)
    }
  })

  it('builds closed SVG paths for every shape kind', () => {
    for (const kind of ALL_KINDS) {
      const path = shapeSvgPath(kind, 100, 80)
      expect(path.startsWith('M '), kind).toBe(true)
      expect(path.endsWith('Z'), kind).toBe(true)
    }
  })
})
