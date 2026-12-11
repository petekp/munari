// @vitest-environment happy-dom
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface, type SurfaceFrame, type ViewportState } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { createPlaneGeometry, deformGpuGeometry, type GpuGeometry } from './webgpu'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, nowMs: elapsedMs, viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  surface.tick(frame)
  return frame.items
}

describe('WebGPU Surface deform', () => {
  const roots: Root[] = []
  let capture: ReturnType<typeof makeCrossingTestCapture>['capture']

  beforeEach(() => {
    const fixture = makeCrossingTestCapture(vi.fn())
    capture = fixture.capture
    setCaptureEngine(fixture.engine)
  })

  afterEach(() => {
    for (const root of roots.splice(0)) flushSync(() => root.unmount())
    setCaptureEngine(null)
    document.body.replaceChildren()
  })

  it('keeps a Surface deformed while its geometry stays bent, until deform() lays it flat again', () => {
    const canvasId = 'deform-held-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer } = stubRenderer()
    host.renderer = renderer
    internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry })
    capture.painted = true
    capture.paintCount = 1
    let shape: 'bend' | 'leave' | 'flatten' = 'leave'
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    try {
      flushSync(() => root.render(createElement(Surface, {
        canvasId,
        inScene: true,
        size: [200, 120],
        segments: [4, 4],
        onFrame: (ctx) => {
          if (shape === 'bend') ctx.deform((x, y) => ({ x, y, z: 12 * Math.sin(x / 40) }))
          if (shape === 'flatten') ctx.deform((x, y) => ({ x, y, z: 0 }))
          return false
        },
      }, createElement('div', null, 'Sheet'))))
      const surface = [...internal.surfaces.values()][0]
      if (!surface) throw new Error('Missing registered Surface')
      let elapsed = 0
      const frame = () => {
        elapsed += 16
        const [item] = drawItemsAt(surface, host.viewport, elapsed)
        item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
      }
      for (let i = 0; i < 3; i++) frame()

      shape = 'bend'
      frame()
      shape = 'leave'
      frame()
      expect(surface.deformed()).toBe(true)

      shape = 'flatten'
      frame()
      shape = 'leave'
      frame()
      expect(surface.deformed()).toBe(false)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('writes the plane to the GPU on the frames where a vertex moved, and on no others', () => {
    const canvasId = 'deform-write-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer } = stubRenderer()
    host.renderer = renderer
    const queue = renderer.device.queue
    const writeBuffer = queue.writeBuffer.bind(queue)
    const written: GPUBuffer[] = []
    queue.writeBuffer = (...args: Parameters<GPUQueue['writeBuffer']>) => {
      written.push(args[0])
      writeBuffer(...args)
    }
    const planes: GpuGeometry[] = []
    internal.setEngine({
      ...makeCrossingTestEngine(),
      createPlaneGeometry: (...args: Parameters<typeof createPlaneGeometry>) => {
        const plane = createPlaneGeometry(...args)
        planes.push(plane)
        return plane
      },
      deformGpuGeometry,
    })
    capture.painted = true
    capture.paintCount = 1
    let lift = 0
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    try {
      flushSync(() => root.render(createElement(Surface, {
        canvasId,
        inScene: true,
        size: [200, 120],
        segments: [4, 4],
        onFrame: (ctx) => {
          const last = ctx.geometry.vertexCount - 1
          ctx.deform((x, y, i) => ({ x, y: y + 3, z: i === last ? lift : 0 }))
          return false
        },
      }, createElement('div', null, 'Sheet'))))
      const surface = [...internal.surfaces.values()][0]
      if (!surface) throw new Error('Missing registered Surface')
      let elapsed = 0
      const positionWrites = () => {
        elapsed += 16
        const [item] = drawItemsAt(surface, host.viewport, elapsed)
        item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
        const plane = planes.at(-1)
        if (!plane) throw new Error('No plane was built')
        const count = written.filter((buffer) => buffer === plane.posBuffer).length
        written.length = 0
        return count
      }
      positionWrites()
      expect(positionWrites()).toBe(0)
      lift = 1e-4
      expect(positionWrites()).toBe(1)
      expect(positionWrites()).toBe(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('starts a plane rebuilt for a new size or new segments, or prepared after a lost renderer, in the shape the scene last gave it', () => {
    const canvasId = 'deform-rebuild-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer } = stubRenderer()
    host.renderer = renderer
    const device = renderer.device
    const createBuffer = device.createBuffer.bind(device)
    device.createBuffer = (descriptor: GPUBufferDescriptor) => Object.assign(createBuffer(descriptor), { size: descriptor.size })
    const planes: GpuGeometry[] = []
    internal.setEngine({
      ...makeCrossingTestEngine(),
      createPlaneGeometry: (...args: Parameters<typeof createPlaneGeometry>) => {
        const plane = createPlaneGeometry(...args)
        planes.push(plane)
        return plane
      },
      deformGpuGeometry,
    })
    capture.painted = true
    capture.paintCount = 1
    let shapes = false
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const render = (size: readonly [number, number], segments: readonly [number, number]) =>
      flushSync(() => root.render(createElement(Surface, {
        canvasId,
        inScene: true,
        size,
        segments,
        onFrame: (ctx) => {
          if (!shapes) return false
          ctx.deform((x, y) => ({ x, y, z: 12 * Math.sin(x / 40) }))
          ctx.setExtraAttribute(0, new Float32Array(ctx.geometry.vertexCount * 2).fill(1))
          return false
        },
      }, createElement('div', null, 'Sheet'))))
    const latestPlane = () => {
      const plane = planes.at(-1)
      if (!plane) throw new Error('No plane was built')
      return plane
    }
    try {
      render([200, 120], [4, 4])
      const surface = [...internal.surfaces.values()][0]
      if (!surface) throw new Error('Missing registered Surface')
      let elapsed = 0
      const frame = () => {
        elapsed += 16
        const [item] = drawItemsAt(surface, host.viewport, elapsed)
        item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
      }
      frame()
      shapes = true
      frame()
      shapes = false

      const extraBytes = (plane: GpuGeometry) => plane.extraBuffers.get(0)?.size

      render([240, 120], [4, 4])
      expect(planes).toHaveLength(2)
      expect(latestPlane().deformed).toBe(true)
      expect(extraBytes(latestPlane())).toBe(latestPlane().vertexCount * 2 * 4)

      const sameCount = latestPlane().vertexCount
      render([240, 120], [8, 4])
      expect(planes).toHaveLength(3)
      expect(latestPlane().vertexCount).toBeGreaterThan(sameCount)
      expect(latestPlane().deformed).toBe(true)
      expect(extraBytes(latestPlane())).toBe(latestPlane().vertexCount * 2 * 4)

      surface.onRendererLost()
      for (const ready of internal.readyListeners) ready()
      expect(planes).toHaveLength(4)
      expect(latestPlane().deformed).toBe(true)
      expect(extraBytes(latestPlane())).toBe(latestPlane().vertexCount * 2 * 4)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })
})
