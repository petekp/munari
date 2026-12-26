// @vitest-environment happy-dom
// Surface material policy — texture identity and premultiplied blending.
//
// These properties fail as dark fringes or one blank resize, not as thrown
// errors. The tests pin the live Three objects rather than restating props.

import { createElement, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { uniform } from 'three/tsl'
import { configureSurfaceMaterial, useSurfaceNodes, type SurfaceNodes } from './surfaceMaterials'
import { createDomSurfaceTexture } from './surfaceSourceTexture'
import {
  DEFAULT_PART,
  SurfaceMaterialContext,
  SurfacePartContext,
  type SurfaceMaterialValue,
  type SurfacePartValue,
} from './surfaceContext'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

describe('a DOM Surface texture', () => {
  it('is born encoded and premultiplied', () => {
    const canvas = document.createElement('canvas')
    canvas.width = 200
    canvas.height = 100
    const texture = createDomSurfaceTexture(canvas, 1, false)
    expect(texture.image).toBe(canvas)
    expect(texture.colorSpace).toBe(THREE.NoColorSpace)
    expect(texture.premultiplyAlpha).toBe(true)
    texture.dispose()
  })
})

describe('custom material configuration', () => {
  it('configures one material once and leaves its other policy untouched', () => {
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
    const version = material.version
    configureSurfaceMaterial(material)
    expect(material.premultipliedAlpha).toBe(true)
    expect(material.depthWrite).toBe(false)
    expect(material.version).toBeGreaterThan(version)
    const configuredVersion = material.version
    configureSurfaceMaterial(material)
    expect(material.version).toBe(configuredVersion)
  })

  it('configures every material in an authored material array', () => {
    const materials = [new THREE.MeshBasicMaterial(), new THREE.MeshStandardMaterial()]
    configureSurfaceMaterial(materials)
    expect(materials.every((material) => material.premultipliedAlpha)).toBe(true)
  })
})

// The contract is reference identity: the hook must hand back the
// PRESENTER's radii/size uniform nodes, not copies — a private copy
// compiles fine and then never tracks a chrome change. And the returned
// object must keep ITS identity across renders, because it is what a
// material built once holds.
describe('useSurfaceNodes', () => {
  function harness(texture: () => THREE.CanvasTexture) {
    const slot: SurfaceMaterialValue = {
      radii: uniform(new THREE.Vector4(4, 4, 4, 4)),
      size: uniform(new THREE.Vector2(200, 100)),
      carried: uniform(0),
      transparent: true,
      beforeDraw: () => () => {},
      hold: () => () => {},
      holdDraw: () => () => {},
      drawsColor: () => false,
      flat: true,
      holdLanding: () => () => {},
      fail: () => () => {},
      facesCamera: true,
      finish: null,
    }
    const stub: Pick<SurfaceSourceRuntime, 'texture'> = { texture }
    // SAFETY: the hook reaches only `runtime.texture()`; the rest of the
    // runtime never runs in this test, so a stub carrying that one method
    // stands in for the full interface.
    const runtime = stub as SurfaceSourceRuntime
    const part: SurfacePartValue = {
      id: DEFAULT_PART,
      runtime,
      size: [200, 100],
      captureRoot: null,
      pageRoot: null,
      source: undefined,
      setPageRoot: () => {},
      setMeasuredSize: () => {},
    }
    const seen: SurfaceNodes[] = []
    function Probe(): ReactNode {
      seen.push(useSurfaceNodes())
      return null
    }
    const container = document.createElement('div')
    const root = createRoot(container)
    const render = () =>
      flushSync(() =>
        root.render(
          createElement(
            SurfacePartContext,
            { value: part },
            createElement(SurfaceMaterialContext, { value: slot }, createElement(Probe)),
          ),
        ),
      )
    return { slot, seen, render, unmount: () => flushSync(() => root.unmount()) }
  }

  it('wires the presenter’s own uniform nodes and keeps its identity', () => {
    const canvas = document.createElement('canvas')
    canvas.width = 200
    canvas.height = 100
    const first = createDomSurfaceTexture(canvas, 1, false)
    let texture = first
    const { slot, seen, render, unmount } = harness(() => texture)

    render()
    const [wired] = seen
    if (!wired) throw new Error('the probe never rendered')
    expect(wired.radii).toBe(slot.radii)
    expect(wired.size).toBe(slot.size)
    expect(wired.map.value).toBe(first)

    // A texture swap lands as a value write into the SAME node — the one
    // the built material is holding.
    const replacement = createDomSurfaceTexture(canvas, 1, false)
    texture = replacement
    render()
    expect(seen[1]).toBe(wired)
    expect(wired.map.value).toBe(replacement)
    unmount()
  })

  it('names the hook the caller used when it runs outside a Surface.Mesh material', () => {
    function Outside(): ReactNode {
      useSurfaceNodes()
      return null
    }
    const errors: unknown[] = []
    const root = createRoot(document.createElement('div'), { onUncaughtError: (error) => errors.push(error) })
    flushSync(() => root.render(createElement(Outside)))
    expect(String(errors[0])).toMatch(
      /useSurfaceNodes\(\) must be used inside the component passed as the `material`/,
    )
  })
})
