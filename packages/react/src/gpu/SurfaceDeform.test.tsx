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
import { createPlaneGeometry, deformGpuGeometry } from './webgpu'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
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
})
