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
const paintedAround: SurfaceChrome = { ...rounded, cornersCarried: false }
const square: SurfaceChrome = { radii: [0, 0, 0, 0], shadow: [], outlines: [], boxAlpha: 1, outset: 4, cornersCarried: false }

function measure(radius: SurfaceRadius, chrome: SurfaceChrome, alpha: 'opaque' | 'source') {
  const seen: ReturnType<typeof useSurfaceMeshRadius>[] = []
  function Probe() {
    const material = useRef<THREE.Material | null>(null)
    seen.push(useSurfaceMeshRadius(radius, 200, 100, chrome, alpha, material))
    return null
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => root.render(createElement(Probe)))
  flushSync(() => root.unmount())
  const measured = seen.at(-1)
  if (!measured) throw new Error('The probe never rendered')
  return { radii: measured.uniforms.radii.value.toArray(), cut: measured.cut.value }
}

it('gives every material the measured corners when the capture carries them', () => {
  expect(measure('auto', rounded, 'source')).toEqual({ radii: [16, 16, 16, 16], cut: 0 })
})

it('cuts the corners in the default material wherever the capture does not carry them', () => {
  expect(measure('auto', rounded, 'opaque')).toEqual({ radii: [16, 16, 16, 16], cut: 1 })
  expect(measure(12, rounded, 'source')).toEqual({ radii: [12, 12, 12, 12], cut: 1 })
  expect(measure('auto', paintedAround, 'source')).toEqual({ radii: [16, 16, 16, 16], cut: 1 })
})

it('cuts nothing from a square box, so its pad is drawn', () => {
  expect(measure('auto', square, 'source')).toEqual({ radii: [0, 0, 0, 0], cut: 0 })
})
