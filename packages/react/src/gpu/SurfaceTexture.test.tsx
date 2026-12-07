// @vitest-environment happy-dom

import { createElement, createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface, type SurfaceFrame, type ViewportState } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface, type SurfaceTexture } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  surface.tick(frame)
  return frame.items
}

describe('/gpu Surface texture handle', () => {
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
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('presents a Surface drawn nowhere in the scene through the draws that sample its texture', () => {
    const canvasId = 'sampled-only-surface'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer, samplingDraws } = stubRenderer()
    host.renderer = renderer
    internal.setEngine(makeCrossingTestEngine())
    capture.painted = true
    capture.paintCount = 1
    const texture = createRef<SurfaceTexture>()
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    try {
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, size: [200, 120], drawInScene: false, textureRef: texture }, createElement('div', null, 'Sampled')))
      })
      const surface = [...internal.surfaces.values()][0]
      const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')
      if (!surface || !slot) throw new Error('Missing registered Surface or its page slot')
      const sample = (colorWritten: boolean) => {
        const view = texture.current?.getView(renderer) ?? null
        for (const complete of samplingDraws.splice(0)) complete({ colorWritten, triangles: 2 })
        return view
      }

      expect(drawItemsAt(surface, host.viewport, 16)).toHaveLength(0)
      expect(host.workClaims()).toBe(1)
      for (let t = 32; t <= 560; t += 16) drawItemsAt(surface, host.viewport, t)
      expect(host.workClaims()).toBe(0)
      expect(sample(true)).not.toBeNull()
      expect(slot.style.visibility).toBe('')
      expect(drawItemsAt(surface, host.viewport, 576)).toHaveLength(0)
      expect(slot.style.visibility).toBe('')
      sample(false)
      expect(slot.style.visibility).toBe('')
      sample(true)
      expect(slot.style.visibility).toBe('hidden')
      expect(surface.hears()).toBe(false)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('lends the capture of a drawn Surface to another material without making that material its presenter', () => {
    const canvasId = 'lent-capture-surface'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer, samplingDraws } = stubRenderer()
    const other = stubRenderer().renderer
    host.renderer = renderer
    let uploaded = false
    internal.setEngine(makeCrossingTestEngine({
      onUpload() { uploaded = true }, uploaded: () => uploaded, uploadedGen: () => 1, uploadedRead: () => 1,
    }))
    capture.painted = true
    capture.paintCount = 1
    const texture = createRef<SurfaceTexture>()
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    try {
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, size: [200, 120], textureRef: texture }, createElement('div', null, 'Lent')))
      })
      const surface = [...internal.surfaces.values()][0]
      if (!surface || !texture.current) throw new Error('Missing registered Surface or its texture handle')
      expect(texture.current.ready()).toBe(false)
      expect(texture.current.getView(renderer)).toBeNull()

      expect(drawItemsAt(surface, host.viewport, 16)).toHaveLength(1)
      expect(texture.current.ready()).toBe(true)
      expect(texture.current.getView(renderer)).not.toBeNull()
      expect(texture.current.getView(other)).toBeNull()
      expect(samplingDraws).toHaveLength(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('keeps a drawn Surface write-free while its draw binds a placeholder for a texture it samples, up to the current-capture wait', () => {
    const { renderer } = stubRenderer()
    const mount = (canvasId: string) => {
      const host = getOrCreateGpuHost(canvasId)
      const internal = hostInternals.get(host)
      if (!internal) throw new Error('Missing test canvas')
      host.renderer = renderer
      internal.setEngine(makeCrossingTestEngine())
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, size: [200, 120] }, createElement('div', null, 'Sampling')))
      })
      const surface = [...internal.surfaces.values()][0]
      if (!surface) throw new Error('Missing registered Surface')
      return { host, internal, surface }
    }
    const firstColorFrameAt = ({ host, surface }: ReturnType<typeof mount>, pendingUntil: number) => {
      for (let t = 16; t <= 1000; t += 16) {
        const [item] = drawItemsAt(surface, host.viewport, t)
        if (!item) throw new Error('The Surface drew nothing')
        if (item.colorWrite) return t
        item.onPassComplete?.({ colorWritten: false, triangles: 2, samplesPending: t < pendingUntil })
      }
      return null
    }
    capture.painted = true
    capture.paintCount = 1
    const answered = mount('pending-sample-answered')
    const unanswered = mount('pending-sample-unanswered')
    try {
      expect(firstColorFrameAt(answered, 160)).toBe(176)
      expect(firstColorFrameAt(unanswered, Infinity)).toBeGreaterThanOrEqual(500)
    } finally {
      for (const { host, internal } of [answered, unanswered]) {
        host.renderer = null
        internal.setEngine(null)
      }
    }
  })
})
