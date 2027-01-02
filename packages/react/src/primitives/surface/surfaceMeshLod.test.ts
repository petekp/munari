// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { cameraDistance, projectedJacobianDensity } from '@munari/core'
import { useSurfaceLod } from './surfaceMeshLod'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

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
  // Run enough frames for phase alignment + LOD_AGREE consecutive looks.
  for (let i = 0; i < 25; i++) api.stepLod(mesh, input)
}

describe('useSurfaceLod (projected Jacobian)', () => {
  it('proposes an updated tier for a tilted wide perspective quad', () => {
    const { api, unmount } = mountLod()
    const { runtime, proposeTier } = makeRuntime(1)
    const width = 600
    const height = 120
    const camZ = cameraDistance(720, 42)
    const camera = new THREE.PerspectiveCamera(42, 1280 / 720, 1, camZ * 4)
    camera.position.set(0, 0, camZ)
    const geom = new THREE.PlaneGeometry(width, height)
    const mesh = new THREE.Mesh(geom)
    mesh.position.set(0, 0, 220)
    mesh.rotation.y = Math.PI / 4
    const canvas = makeCanvas(2560, 1440)

    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })

    camera.updateMatrixWorld()
    mesh.updateWorldMatrix(true, false)
    const mvp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld)
    const { sigmaMax } = projectedJacobianDensity({
      mvp: mvp.elements,
      viewportWidth: canvas.width,
      viewportHeight: canvas.height,
      widthCss: width,
      heightCss: height,
      localWidth: width,
      localHeight: height,
    })
    expect(sigmaMax).toBeGreaterThan(2)
    const lastCall = proposeTier.mock.calls.at(-1)
    expect(lastCall?.[1]).toBeGreaterThan(1)
    geom.dispose()
    unmount()
  })

  it('proposes an updated tier for an orthographic camera without skipping it', () => {
    const { api, unmount } = mountLod()
    const { runtime, proposeTier } = makeRuntime(1)
    const width = 320
    const height = 200
    const camera = new THREE.OrthographicCamera(-640, 640, 360, -360, -500, 500)
    camera.position.set(0, 0, 100)
    const geom = new THREE.PlaneGeometry(width, height)
    const mesh = new THREE.Mesh(geom)
    mesh.scale.set(2, 2, 1)
    const canvas = makeCanvas(2560, 1440)

    stepUntilAgree(api, mesh, { runtime, resolution: 'auto', width, height, camera, canvas, pixelBlock: 1, page: null })

    // Initial seed call is 1; orthographic scale 2 × DPR 2 asks for a higher tier (4).
    expect(proposeTier.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(proposeTier.mock.calls.at(-1)?.[1]).toBeGreaterThanOrEqual(3)
    geom.dispose()
    unmount()
  })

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
    camera.updateProjectionMatrix()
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

  it('tracks geometry localCenter and camera parent transforms identically to moved meshes', () => {
    const width = 320
    const height = 200
    const canvas = makeCanvas(1000, 1000)

    const movedLod = mountLod()
    const movedRt = makeRuntime(1)
    const cam1 = new THREE.PerspectiveCamera(90, 1, 1, 5000)
    cam1.position.set(0, 0, 500)
    const geom1 = new THREE.PlaneGeometry(width, height)
    const mesh1 = new THREE.Mesh(geom1)
    mesh1.position.set(0, 0, 240)
    stepUntilAgree(movedLod.api, mesh1, { runtime: movedRt.runtime, resolution: 'auto', width, height, camera: cam1, canvas, pixelBlock: 1, page: null })

    const offsetLod = mountLod()
    const offsetRt = makeRuntime(1)
    const rig = new THREE.Group()
    rig.position.set(0, 0, 500)
    const cam2 = new THREE.PerspectiveCamera(90, 1, 1, 5000)
    rig.add(cam2)
    const geom2 = new THREE.PlaneGeometry(width, height)
    geom2.translate(0, 0, 240)
    const mesh2 = new THREE.Mesh(geom2)
    stepUntilAgree(offsetLod.api, mesh2, { runtime: offsetRt.runtime, resolution: 'auto', width, height, camera: cam2, canvas, pixelBlock: 1, page: null })

    expect(offsetRt.proposeTier.mock.calls.at(-1)?.[1]).toBe(movedRt.proposeTier.mock.calls.at(-1)?.[1])
    geom1.dispose()
    geom2.dispose()
    movedLod.unmount()
    offsetLod.unmount()
  })
})
