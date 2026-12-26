// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { SurfaceChrome } from '@munari/core'
import { createSurfaceStore } from './surfaceHandle'
import { drawsPad, partCovers, useSurfacePadDrawer, type SurfacePadDrawer } from './surfacePadDraw'

const rounded: SurfaceChrome = { radii: [16, 16, 16, 16], shadow: [], outlines: [], boxAlpha: 1, outset: 20, cornersCarried: true }
const paintedAround: SurfaceChrome = { ...rounded, cornersCarried: false }
const square: SurfaceChrome = { radii: [0, 0, 0, 0], shadow: [], outlines: [], boxAlpha: 1, outset: 20, cornersCarried: false }
const plane: SurfacePadDrawer = { alpha: 'source', flat: true, radius: 'auto' }

it('draws the pad from a blended plane that cuts no corners', () => {
  expect(drawsPad(plane, rounded)).toBe(true)
  expect(drawsPad(plane, square)).toBe(true)
  expect(drawsPad({ ...plane, radius: 0 }, rounded)).toBe(true)
  expect(drawsPad({ ...plane, radius: [0, 0, 0, 0] }, square)).toBe(true)
})

it('draws the box alone from every other presenter', () => {
  expect(drawsPad({ ...plane, alpha: 'opaque' }, square)).toBe(false)
  expect(drawsPad({ ...plane, flat: false }, square)).toBe(false)
  expect(drawsPad(plane, paintedAround)).toBe(false)
  expect(drawsPad({ ...plane, radius: 12 }, rounded)).toBe(false)
  expect(drawsPad({ ...plane, radius: [0, 0, 8, 0] }, square)).toBe(false)
})

it('covers a glow by the render order of the part it draws, and by any order once opaque', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const store = createSurfaceStore()
  expect(partCovers(store, 'main', 0)).toBe(true)
  expect(partCovers(store, 'main', 1)).toBe(false)
  const Drawer = ({ renderOrder, alpha }: { renderOrder: number; alpha: 'source' | 'opaque' }) => {
    useSurfacePadDrawer(store, 'main', true, { renderOrder, alpha })
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(createElement(Drawer, { renderOrder: 2, alpha: 'source' })))
    expect(partCovers(store, 'main', 2)).toBe(true)
    expect(partCovers(store, 'main', 3)).toBe(false)
    act(() => root.render(createElement(Drawer, { renderOrder: 3, alpha: 'source' })))
    expect(partCovers(store, 'main', 3)).toBe(true)
    act(() => root.render(createElement(Drawer, { renderOrder: -1, alpha: 'opaque' })))
    expect(partCovers(store, 'main', 3)).toBe(true)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
