import { expect, it } from 'vitest'
import type { SurfaceChrome } from '@munari/core'
import { drawsPad, type SurfacePadDrawer } from './surfacePadDraw'

const rounded: SurfaceChrome = { radii: [16, 16, 16, 16], shadow: [], outset: 20, cornersCarried: true }
const paintedAround: SurfaceChrome = { ...rounded, cornersCarried: false }
const square: SurfaceChrome = { radii: [0, 0, 0, 0], shadow: [], outset: 20, cornersCarried: false }
const plane: SurfacePadDrawer = { alpha: 'source', flat: true, custom: false, radius: 'auto' }

it('draws the pad from a blended default plane that cuts no corners', () => {
  expect(drawsPad(plane, rounded)).toBe(true)
  expect(drawsPad(plane, square)).toBe(true)
  expect(drawsPad({ ...plane, radius: 0 }, rounded)).toBe(true)
  expect(drawsPad({ ...plane, radius: [0, 0, 0, 0] }, square)).toBe(true)
})

it('draws the box alone from every other presenter', () => {
  expect(drawsPad({ ...plane, alpha: 'opaque' }, square)).toBe(false)
  expect(drawsPad({ ...plane, flat: false }, square)).toBe(false)
  expect(drawsPad({ ...plane, custom: true }, square)).toBe(false)
  expect(drawsPad(plane, paintedAround)).toBe(false)
  expect(drawsPad({ ...plane, radius: 12 }, rounded)).toBe(false)
  expect(drawsPad({ ...plane, radius: [0, 0, 8, 0] }, square)).toBe(false)
})
