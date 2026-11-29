// @vitest-environment happy-dom
// WebGPU Surface refresh modes — defaults to `'auto'` (repaints React DOM
// mutations without ambient CSS animation churn), supports `'manual'` +
// `refreshKey`, and honors `CaptureEngine.honorsSurfaceLive` for `'live'`.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, HOVER_ATTR, setCaptureEngine, type CaptureEngine, type DomTextureSource } from '@munari/core'
import { getOrCreateGpuHost, hostInternals } from './host'
import * as realGpuEngine from './gpuEngine'
import { Surface } from './Surface'

describe('WebGPU Surface refresh modes', () => {
  const roots: Root[] = []
  let repaint: ReturnType<typeof vi.fn<(options?: { immediate?: boolean }) => void>>
  let setLiveSpy: ReturnType<typeof vi.fn<(live: boolean) => void>>
  let liveHistory: boolean[]
  let honorsLive = true
  let mockDrawTrailsPaint = false
  let mockPainted = false
  let mockPaintCount = 0

  beforeEach(() => {
    repaint = vi.fn<(options?: { immediate?: boolean }) => void>()
    setLiveSpy = vi.fn<(live: boolean) => void>()
    liveHistory = []
    honorsLive = true
    mockDrawTrailsPaint = false
    mockPainted = false
    mockPaintCount = 0
    const engine: CaptureEngine = {
      name: 'mock-gpu-surface-test',
      native: true,
      get honorsSurfaceLive() {
        return honorsLive
      },
      available: () => true,
      refusal: 'unused',
      createSource(content, w, h, options) {
        liveHistory.push(Boolean(options?.live))
        const host = document.createElement('div')
        const element = content instanceof HTMLElement ? content : document.createElement('div')
        host.append(element)
        const source: DomTextureSource = {
          sourceId: 1,
          canvas: document.createElement('canvas'),
          host,
          element,
          get drawTrailsPaint() {
            return mockDrawTrailsPaint
          },
          setHostPainted() {},
          repaint,
          setLive: setLiveSpy,
          hearInput: () => () => {},
          scale: () => 1,
          rasterScale: () => [1, 1] as const,
          size: () => [w, h] as const,
          paintedSize: () => [w, h] as const,
          currentPaint: () =>
            mockPainted
              ? {
                  frame: { sourceId: 1, generation: mockPaintCount, at: 0 },
                  paintedSize: [w, h] as const,
                  storeSize: [w, h] as const,
                  changesDuringPaint: 0,
                  read: mockPaintCount,
                }
              : null,
          nextRead: () => mockPaintCount,
          subscribePaint: () => () => {},
          setScale() {},
          setRasterScale() {},
          setSize: () => false,
          resettle() {},
          painted: () => mockPainted,
          paintCount: () => mockPaintCount,
          dispose() {
            element.remove()
            host.remove()
          },
        }
        return source
      },
    }
    setCaptureEngine(engine)
  })

  afterEach(() => {
    for (const root of roots.splice(0)) flushSync(() => root.unmount())
    setCaptureEngine(null)
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('auto-repaints on React DOM mutations by default while ignoring no-op renders and twin attrs', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-auto-test',
          exclusive: false,
          size: [200, 120],
        }, createElement('div', { 'data-theme': 'crimson' }, 'Card')),
      )
    })
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()
    expect(liveHistory).toEqual([false])

    // Re-rendering with identical DOM attributes must not repaint.
    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-auto-test',
          exclusive: false,
          size: [200, 120],
        }, createElement('div', { 'data-theme': 'crimson' }, 'Card')),
      )
    })
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    // Munari pointer twin attributes alone must not trigger auto-repaint.
    const card = container.ownerDocument.querySelector('[data-theme="crimson"]')
    expect(card).not.toBeNull()
    card?.setAttribute(HOVER_ATTR, '')
    card?.setAttribute(ACTIVE_ATTR, '')
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    // Real React prop/style updates inside the Surface repaint automatically.
    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-auto-test',
          exclusive: false,
          size: [200, 120],
        }, createElement('div', { 'data-theme': 'holographic', style: { color: '#101218' } }, 'Card')),
      )
    })
    await Promise.resolve()
    expect(repaint).toHaveBeenCalledTimes(1)
    expect(repaint).toHaveBeenCalledWith({ immediate: true })
  })

  it('stays frozen in manual mode on DOM mutations until refreshKey changes', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-manual-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'manual',
          refreshKey: 'crimson',
        }, createElement('div', { 'data-theme': 'crimson' }, 'Card')),
      )
    })
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    // Mutating child DOM while staying in manual mode with unchanged refreshKey does not repaint.
    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-manual-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'manual',
          refreshKey: 'crimson',
        }, createElement('div', { 'data-theme': 'holographic' }, 'Updated Card')),
      )
    })
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-manual-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'manual',
          refreshKey: 'holographic',
        }, createElement('div', { 'data-theme': 'holographic' }, 'Updated Card')),
      )
    })
    expect(repaint).toHaveBeenCalledTimes(1)
    expect(repaint).toHaveBeenCalledWith({ immediate: true })
  })

  it('honors honorsSurfaceLive for live mode and falls back to auto mutation tracking on snapdom', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-live-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'live',
        }, createElement('div', { 'data-step': '1' }, 'One')),
      )
    })
    expect(liveHistory).toEqual([true])

    // DOM mutations do not double-repaint while the native engine is already live.
    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-live-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'live',
        }, createElement('div', { 'data-step': '2' }, 'Two')),
      )
    })
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-live-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'auto',
        }, createElement('div', { 'data-step': '2' }, 'Two')),
      )
    })
    expect(setLiveSpy).toHaveBeenCalledWith(false)

    // When engine ignores Surface.live (snapDOM), live mode degrades to not live + auto mutation tracking.
    honorsLive = false
    const container2 = document.createElement('div')
    document.body.append(container2)
    const root2 = createRoot(container2)
    roots.push(root2)
    flushSync(() => {
      root2.render(
        createElement(Surface, {
          canvasId: 'refresh-snapdom-live-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'live',
        }, createElement('div', { 'data-step': '1' }, 'Snap')),
      )
    })
    expect(liveHistory).toEqual([true, false])

    flushSync(() => {
      root2.render(
        createElement(Surface, {
          canvasId: 'refresh-snapdom-live-test',
          exclusive: false,
          size: [200, 120],
          refresh: 'live',
        }, createElement('div', { 'data-step': '2' }, 'Snap Updated')),
      )
    })
    await Promise.resolve()
    expect(repaint).toHaveBeenCalledTimes(1)
  })

  it('releases workClaims when a drawTrailsPaint source paints on the landing-to-page transition', () => {
    const canvasId = 'landing-extra-upload-claim-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    let uploaded = false
    let uploadedRead = -1

    // Minimal host renderer + GpuEngine stub so Surface registers and ticks through crossing phases.
    // SAFETY: only `renderer` truthiness and `device` identity are needed by mocked engine methods.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const stubMat: ReturnType<typeof realGpuEngine.buildSurfaceMaterial> = {
      ready: Promise.resolve(),
      isReady: () => true,
      isPending: () => false,
      usesDynamicFrameOffset: true,
      ensureBindGroup: () => null,
      pipelineFor: () => null,
      writeCustomUniforms() {},
      updateFrameUniforms() {},
      dispose() {},
    }
    let uploadedGen = -1
    // SAFETY: stub GPU buffer is never passed to WebGPU in happy-dom unit tests.
    const stubBuffer = {} as GPUBuffer
    internal.setEngine({
      ...realGpuEngine,
      createGpuSurfaceTexture: () => ({
        // SAFETY: stub sampler is forwarded untouched into GpuDrawItem.
        sampler: {} as GPUSampler,
        syncUpload(_src: DomTextureSource, gen: number, read: number) {
          uploaded = true
          uploadedGen = gen
          uploadedRead = read
        },
        uploaded: () => uploaded,
        uploadedGeneration: () => uploadedGen,
        uploadedRead: () => uploadedRead,
        // SAFETY: stub texture view is forwarded untouched into GpuDrawItem.
        view: () => ({}) as GPUTextureView,
        dispose() {},
      }),
      createPlaneGeometry: () => ({
        positions: new Float32Array(12),
        uvs: new Float32Array(8),
        indices: new Uint32Array(6),
        indexCount: 6,
        vertexCount: 4,
        posBuffer: stubBuffer,
        uvBuffer: stubBuffer,
        indexBuffer: stubBuffer,
        extraBuffers: new Map(),
        bounds: { minX: -100, minY: -60, minZ: 0, maxX: 100, maxY: 60, maxZ: 0 },
        updatePositions() {},
        setExtraAttribute() {},
        dispose() {},
      }),
      buildSurfaceMaterial: () => stubMat,
      syncSurfaceMaterialSlot: () => ({ mat: stubMat, active: { isFinish: false, factory: undefined } }),
      deformGpuGeometry() {},
      resolveKeyPos: () => [0, 0, 100] as const,
    })

    mockDrawTrailsPaint = true
    mockPainted = true
    mockPaintCount = 1

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(
          createElement(Surface, { canvasId, inScene: true, size: [200, 120] }, createElement('div', null, 'Sheet')),
        )
      })
      const surface = [...internal.surfaces.values()][0]!

      // Advance lifting -> gl (ramp=1) and drain initial extraUploads -> 0.
      for (let i = 0; i < 3; i++) {
        const drawn = surface.tick(16, (i + 1) * 16, host.viewport)
        const item = drawn && 'onPassComplete' in drawn ? drawn : null
        item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
      }
      expect(host.workClaims()).toBe(0)

      // Flip back to page (enters 'landing') and emit a trailing paint on the landing tick itself.
      flushSync(() => {
        root.render(
          createElement(Surface, { canvasId, inScene: false, size: [200, 120] }, createElement('div', null, 'Sheet')),
        )
      })
      mockPaintCount = 2
      expect(surface.tick(16, 64, host.viewport)).toBeNull()

      // Even if one extra tick runs in page phase, workClaims must be 0 and never stay stuck at 1.
      expect(surface.tick(16, 80, host.viewport)).toBeNull()
      expect(host.workClaims()).toBe(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })
})
