// @vitest-environment happy-dom
import { createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type * as THREE from 'three'
import { afterEach, expect, it } from 'vitest'
import type { SurfaceChrome } from '@munari/core'
import type { SurfaceRadius } from './SurfaceMesh'
import { useSurfaceMeshRadius } from './surfaceMeshMaterial'

afterEach(() => document.body.replaceChildren())

const rounded: SurfaceChrome = { radii: [16, 16, 16, 16], shadow: [], outlines: [], boxAlpha: 1, outset: 20, cornersCarried: true }
const inkless: SurfaceChrome = { ...rounded, outset: 0 }
const paintedAround: SurfaceChrome = { ...rounded, cornersCarried: false }
const square: SurfaceChrome = { radii: [0, 0, 0, 0], shadow: [], outlines: [], boxAlpha: 1, outset: 4, cornersCarried: false }

function measureUniforms(radius: SurfaceRadius, chrome: SurfaceChrome, alpha: 'opaque' | 'source', flat: boolean) {
  const seen: ReturnType<typeof useSurfaceMeshRadius>[] = []
  function Probe() {
    const material = useRef<THREE.Material | null>(null)
    seen.push(useSurfaceMeshRadius({ radius, alpha, flat }, 200, 100, chrome, material))
    return null
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => root.render(createElement(Probe)))
  flushSync(() => root.unmount())
  const measured = seen.at(-1)
  if (!measured) throw new Error('The probe never rendered')
  return measured
}

function measure(radius: SurfaceRadius, chrome: SurfaceChrome, alpha: 'opaque' | 'source', flat = true) {
  const { uniforms, cut } = measureUniforms(radius, chrome, alpha, flat)
  return { radii: uniforms.radii.value.toArray(), cut: cut.value }
}

function masksWithCapture(chrome: SurfaceChrome, flat = true) {
  return measureUniforms('auto', chrome, 'source', flat).uniforms.carried.value === 1
}

it('gives every material the measured corners when the capture carries them', () => {
  expect(measure('auto', rounded, 'source')).toEqual({ radii: [16, 16, 16, 16], cut: 0 })
})

it('cuts the corners in the default material wherever the capture does not carry them', () => {
  expect(measure('auto', rounded, 'opaque')).toEqual({ radii: [16, 16, 16, 16], cut: 1 })
  expect(measure(12, rounded, 'source')).toEqual({ radii: [12, 12, 12, 12], cut: 1 })
  expect(measure('auto', paintedAround, 'source')).toEqual({ radii: [16, 16, 16, 16], cut: 1 })
})

it('cuts a shadow or outline off at the corners of authored geometry, which draws no pad', () => {
  expect(measure('auto', rounded, 'source', false).cut).toBe(1)
  expect(measure('auto', inkless, 'source', false).cut).toBe(0)
})

it('masks a corner with the capture only where no shadow or outline shares its alpha', () => {
  expect(masksWithCapture(inkless)).toBe(true)
  expect(masksWithCapture(inkless, false)).toBe(true)
  expect(masksWithCapture(rounded)).toBe(false)
  expect(masksWithCapture(rounded, false)).toBe(false)
  expect(masksWithCapture({ ...paintedAround, outset: 0 })).toBe(false)
})

it('cuts nothing from a square box, so its pad is drawn', () => {
  expect(measure('auto', square, 'source')).toEqual({ radii: [0, 0, 0, 0], cut: 0 })
})
