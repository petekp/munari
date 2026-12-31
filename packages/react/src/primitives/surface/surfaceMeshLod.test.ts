// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { cameraDistance } from '@munari/core'
import { useSurfaceLod } from './surfaceMeshLod'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function asPartial<T>(partial: Partial<T>): T {
  // SAFETY: test double implements only the members exercised by useSurfaceLod.
  return partial as T
}

function makeRuntime(initialScale: number) {
  const proposeTier = vi.fn()
  const runtime = asPartial<SurfaceSourceRuntime>({
    source: asPartial<SurfaceSourceRuntime['source']>({ scale: () => initialScale }),
    proposeTier,
  })
  return { runtime, proposeTier }
}

function mountLod() {
  let api: ReturnType<typeof useSurfaceLod> | null = null
  function Harness() {
    api = useSurfaceLod()
    return null
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(createElement(Harness)))
  const mounted = api
  if (!mounted) throw new Error('useSurfaceLod did not mount')
  return {
    api: mounted,
    unmount: () => act(() => root.unmount()),
  }
}

function stepUntilAgree(
  api: ReturnType<typeof useSurfaceLod>,
  mesh: THREE.Mesh,
  input: Parameters<ReturnType<typeof useSurfaceLod>['stepLod']>[1],
) {
  for (let i = 0; i < 25; i++) api.stepLod(mesh, input)
}

describe('useSurfaceLod camera support', () => {
  it('updates LOD tier for an orthographic camera as zoom changes', () => {
    const { api, unmount } = mountLod()
    const { runtime, proposeTier } = makeRuntime(1)
    const width = 320
    const height = 200
    const camera = new THREE.OrthographicCamera(-640, 640, 360, -360, -500, 500)
    camera.position.set(0, 0, 100)
    camera.zoom = 2
    camera.updateProjectionMatrix()
    const geom = new THREE.PlaneGeometry(width, height)
    const mesh = new THREE.Mesh(geom)
    const canvas = makeCanvas(1280, 720)

    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })
    expect(proposeTier.mock.calls.length).toBeGreaterThanOrEqual(2)
    const zoomedInTier = proposeTier.mock.calls.at(-1)?.[1]
    expect(zoomedInTier).toBeGreaterThanOrEqual(2)

    proposeTier.mockClear()
    camera.zoom = 0.5
    camera.updateProjectionMatrix()
    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })
    const zoomedOutTier = proposeTier.mock.calls.at(-1)?.[1]
    expect(zoomedOutTier).toBeLessThan(zoomedInTier)

    geom.dispose()
    unmount()
  })

  it('ignores an orthographic camera with a degenerate frustum or non-positive zoom', () => {
    const { api, unmount } = mountLod()
    const { runtime, proposeTier } = makeRuntime(1)
    const width = 320
    const height = 200
    const camera = new THREE.OrthographicCamera(-640, 640, 100, 100, -500, 500)
    const geom = new THREE.PlaneGeometry(width, height)
    const mesh = new THREE.Mesh(geom)
    const canvas = makeCanvas(1280, 720)

    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })
    expect(proposeTier).toHaveBeenCalledTimes(1)

    camera.top = 360
    camera.bottom = -360
    camera.zoom = 0
    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })
    expect(proposeTier).toHaveBeenCalledTimes(1)

    geom.dispose()
    unmount()
  })

  it('preserves perspective camera LOD tier updates', () => {
    const { api, unmount } = mountLod()
    const { runtime, proposeTier } = makeRuntime(1)
    const width = 400
    const height = 240
    const camZ = cameraDistance(720, 42)
    const camera = new THREE.PerspectiveCamera(42, 1280 / 720, 1, camZ * 4)
    camera.position.set(0, 0, camZ)
    const geom = new THREE.PlaneGeometry(width, height)
    const mesh = new THREE.Mesh(geom)
    mesh.position.set(0, 0, camZ / 2)
    const canvas = makeCanvas(1280, 720)

    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })
    expect(proposeTier.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(proposeTier.mock.calls.at(-1)?.[1]).toBeGreaterThan(1)

    geom.dispose()
    unmount()
  })
})
