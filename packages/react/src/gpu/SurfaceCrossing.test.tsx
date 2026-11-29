// @vitest-environment happy-dom
// WebGPU Surface crossing & lazy-resource lifecycle — verifies two-stage
// write-free lift, Stage-2 page hide, zero idle allocations, end-of-frame
// teardown (including degraded renderer=null), PageTarget DOM/focus moves,
// and workClaim drainage when transitioning back to the page.

import { StrictMode, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine, type DomTextureSource } from '@munari/core'
import { createPageTarget } from '../primitives/pageTarget'
import { getOrCreateGpuHost, hostInternals } from './host'
import * as realGpuEngine from './gpuEngine'
import { Surface } from './Surface'

function makeMockGpuEngine(
  texSpy?: {
    readonly onUpload: (gen: number, read: number) => void
    readonly uploaded: () => boolean
    readonly uploadedGen: () => number
    readonly uploadedRead: () => number
    readonly dispose?: () => void
  },
  geoDispose?: () => void,
  matDispose?: () => void,
) {
  // SAFETY: stub GPU buffer is never passed to WebGPU in happy-dom unit tests.
  const stubBuffer = {} as GPUBuffer
  const stubMat: ReturnType<typeof realGpuEngine.buildSurfaceMaterial> = {
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose: matDispose ?? (() => {}),
  }
  return {
    stubMat,
    engine: {
      ...realGpuEngine,
      createGpuSurfaceTexture: () => ({
        // SAFETY: stub sampler is forwarded untouched into GpuDrawItem.
        sampler: {} as GPUSampler,
        syncUpload(_src: DomTextureSource, gen: number, read: number) {
          texSpy?.onUpload(gen, read)
        },
        uploaded: () => texSpy?.uploaded() ?? true,
        uploadedGeneration: () => texSpy?.uploadedGen() ?? 1,
        uploadedRead: () => texSpy?.uploadedRead() ?? 1,
        // SAFETY: stub texture view is forwarded untouched into GpuDrawItem.
        view: () => ({}) as GPUTextureView,
        dispose: texSpy?.dispose ?? (() => {}),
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
        dispose: geoDispose ?? (() => {}),
      }),
      buildSurfaceMaterial: () => stubMat,
      syncSurfaceMaterialSlot: () => ({ mat: stubMat, active: { isFinish: false, factory: undefined } }),
      deformGpuGeometry() {},
      resolveKeyPos: () => [0, 0, 100] as const,
    },
  }
}

describe('WebGPU Surface crossing & lazy lifecycle', () => {
  const roots: Root[] = []
  let repaint: ReturnType<typeof vi.fn<(options?: { immediate?: boolean }) => void>>
  let mockDrawTrailsPaint = false
  let mockPainted = false
  let mockPaintCount = 0
  let sourceCreateCount = 0
  let sourceDisposeCount = 0

  beforeEach(() => {
    repaint = vi.fn<(options?: { immediate?: boolean }) => void>()
    mockDrawTrailsPaint = false
    mockPainted = false
    mockPaintCount = 0
    sourceCreateCount = 0
    sourceDisposeCount = 0
    const engine: CaptureEngine = {
      name: 'mock-gpu-crossing-test',
      native: true,
      honorsSurfaceLive: true,
      available: () => true,
      refusal: 'unused',
      createSource(content, w, h) {
        sourceCreateCount += 1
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
          setLive() {},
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
            sourceDisposeCount += 1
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

  it('releases workClaims when a drawTrailsPaint source paints on the landing-to-page transition', () => {
    const canvasId = 'landing-extra-upload-claim-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    let uploaded = false
    let uploadedRead = -1

    // SAFETY: only `renderer` truthiness and `device` identity are needed by mocked engine methods.
    host.renderer = {} as NonNullable<typeof host.renderer>
    let uploadedGen = -1
    const { engine } = makeMockGpuEngine({
      onUpload(gen, read) { uploaded = true; uploadedGen = gen; uploadedRead = read },
      uploaded: () => uploaded,
      uploadedGen: () => uploadedGen,
      uploadedRead: () => uploadedRead,
    })
    internal.setEngine(engine)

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

  it('allocates zero capture/GPU resources while idle and releases them after landing', () => {
    const canvasId = 'lazy-idle-surface-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    const texDispose = vi.fn()
    const geoDispose = vi.fn()
    const matDispose = vi.fn()
    // SAFETY: only renderer truthiness is exercised in this happy-dom lifecycle test.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const { engine } = makeMockGpuEngine(
      { onUpload() {}, uploaded: () => true, uploadedGen: () => 1, uploadedRead: () => 1, dispose: texDispose },
      geoDispose,
      matDispose,
    )
    internal.setEngine(engine)
    mockPainted = true
    mockPaintCount = 1

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: false, size: [200, 120] }, createElement('div', null, 'Idle')))
      })
      expect(sourceCreateCount).toBe(0)
      expect(internal.surfaces.size).toBe(0)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: true, size: [200, 120] }, createElement('div', null, 'Lifted')))
      })
      expect(sourceCreateCount).toBe(1)
      expect(internal.surfaces.size).toBe(1)

      const surface = [...internal.surfaces.values()][0]!
      // Stage-1 warm-up tick in 'lifting' must stay write-free.
      const warmup = surface.tick(16, 16, host.viewport)
      const warmItem = warmup && 'colorWrite' in warmup ? warmup : null
      expect(warmItem?.colorWrite).toBe(false)
      warmItem?.onPassComplete?.({ colorWritten: false, triangles: 2 })

      // Frame-start promotion into 'gl' emits colorWrite: true and hides page slot only on Stage-2 receipt.
      const draw = surface.tick(16, 32, host.viewport)
      const drawItem = draw && 'colorWrite' in draw ? draw : null
      expect(drawItem?.colorWrite).toBe(true)
      const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')!
      expect(slot.style.visibility).toBe('')
      drawItem?.onPassComplete?.({ colorWritten: true, triangles: 2 })
      expect(slot.style.visibility).toBe('hidden')

      // Landing returns to page and tears down capture + GPU resources at end-of-frame.
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: false, size: [200, 120] }, createElement('div', null, 'Landed')))
      })
      internal.beginRenderFrame()
      surface.tick(16, 48, host.viewport)
      internal.endRenderFrame()
      expect(slot.style.visibility).toBe('')
      expect(sourceDisposeCount).toBe(1)
      expect(texDispose).toHaveBeenCalledTimes(1)
      expect(geoDispose).toHaveBeenCalledTimes(1)
      expect(matDispose).toHaveBeenCalledTimes(1)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('preserves input element identity and focus across PageTarget slot changes and repaints on non-exclusive re-lift', () => {
    const target = createPageTarget()
    const colA = document.createElement('div')
    const colB = document.createElement('div')
    const mount = document.createElement('div')
    document.body.append(colA, colB, mount)
    target.ref(colA)
    const root = createRoot(mount)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(Surface, { canvasId: 'target-test', target, inScene: false }, createElement('input', { id: 'card-input' })),
      )
    })
    const input = colA.querySelector<HTMLInputElement>('#card-input')!
    expect(input).not.toBeNull()
    input.focus()
    expect(document.activeElement).toBe(input)

    // Detach colA and attach colB: input DOM node and focus must stay intact.
    target.ref(null)
    target.ref(colB)
    expect(colB.querySelector('#card-input')).toBe(input)
    expect(document.activeElement).toBe(input)

    // Non-exclusive Surface repaints immediately on every re-lift.
    const nonExMount = document.createElement('div')
    document.body.append(nonExMount)
    const nonExRoot = createRoot(nonExMount)
    roots.push(nonExRoot)
    const host = getOrCreateGpuHost('non-ex-relift')
    // SAFETY: renderer truthiness only.
    host.renderer = {} as NonNullable<typeof host.renderer>
    try {
      flushSync(() => {
        nonExRoot.render(createElement(Surface, { canvasId: 'non-ex-relift', exclusive: false, inScene: true, size: [100, 60] }, createElement('div', null, 'Copy')))
      })
      const firstCalls = repaint.mock.calls.length
      flushSync(() => {
        nonExRoot.render(createElement(Surface, { canvasId: 'non-ex-relift', exclusive: false, inScene: false, size: [100, 60] }, createElement('div', null, 'Copy')))
      })
      flushSync(() => {
        nonExRoot.render(createElement(Surface, { canvasId: 'non-ex-relift', exclusive: false, inScene: true, size: [100, 60] }, createElement('div', null, 'Copy')))
      })
      expect(repaint.mock.calls.length).toBeGreaterThan(firstCalls)
    } finally {
      host.renderer = null
    }
  })

  it('tears down capture source when returning idle without a renderer and re-registers on canvasId change', () => {
    const mount = document.createElement('div')
    document.body.append(mount)
    const root = createRoot(mount)
    roots.push(root)
    const hostA = getOrCreateGpuHost('host-switch-a')
    const hostB = getOrCreateGpuHost('host-switch-b')
    const intA = hostInternals.get(hostA)!
    const intB = hostInternals.get(hostB)!

    // Without a renderer (degraded mode), lifting then returning to inScene=false must dispose the capture source.
    flushSync(() => {
      root.render(createElement(Surface, { canvasId: 'host-switch-a', inScene: true, size: [120, 80] }, createElement('div', null, 'Degraded')))
    })
    expect(sourceCreateCount).toBe(1)
    expect(intA.surfaces.size).toBe(1)

    flushSync(() => {
      root.render(createElement(Surface, { canvasId: 'host-switch-a', inScene: false, size: [120, 80] }, createElement('div', null, 'Degraded')))
    })
    expect(sourceDisposeCount).toBe(1)
    expect(intA.surfaces.size).toBe(0)

    // Changing canvasId while active unregisters from hostA and registers on hostB.
    flushSync(() => {
      root.render(createElement(Surface, { canvasId: 'host-switch-a', inScene: true, size: [120, 80] }, createElement('div', null, 'Move')))
    })
    expect(intA.surfaces.size).toBe(1)
    flushSync(() => {
      root.render(createElement(Surface, { canvasId: 'host-switch-b', inScene: true, size: [120, 80] }, createElement('div', null, 'Move')))
    })
    expect(intA.surfaces.size).toBe(0)
    expect(intB.surfaces.size).toBe(1)
  })

  it('keeps page slot visible and interactive on rapid lift-then-abort before GPU receipt', () => {
    const canvasId = 'rapid-abort-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    // SAFETY: renderer truthiness only.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const { engine } = makeMockGpuEngine()
    internal.setEngine(engine)

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: false, size: [160, 90] }, createElement('div', null, 'Abort')))
      })
      const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')!
      expect(slot.style.visibility).toBe('')

      // Lift starts, then aborts before any GPU pass delivers a receipt.
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: true, size: [160, 90] }, createElement('div', null, 'Abort')))
      })
      expect(slot.style.visibility).toBe('')
      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: false, size: [160, 90] }, createElement('div', null, 'Abort')))
      })

      expect(slot.style.visibility).toBe('')
      expect(slot.inert).toBe(false)
      expect(slot.hasAttribute('aria-hidden')).toBe(false)
      expect(internal.surfaces.size).toBe(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('disposes capture source and unregisters host entry when unmounted while lifted', () => {
    const canvasId = 'unmount-while-lifted-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    // SAFETY: renderer truthiness only.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const { engine } = makeMockGpuEngine()
    internal.setEngine(engine)
    mockPainted = true
    mockPaintCount = 1

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: true, size: [180, 100] }, createElement('div', null, 'Unmount')))
      })
      expect(sourceCreateCount).toBe(1)
      expect(internal.surfaces.size).toBe(1)

      flushSync(() => {
        root.unmount()
      })
      expect(sourceDisposeCount).toBe(1)
      expect(internal.surfaces.size).toBe(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it('keeps page DOM visible and interactive when canvasId has no mounted SurfaceCanvas', () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(
          Surface,
          { canvasId: 'missing-canvas-host-test', inScene: true, size: [150, 80] },
          createElement('button', { type: 'button' }, 'Clickable'),
        ),
      )
    })

    const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')!
    expect(slot.style.visibility).toBe('')
    expect(slot.inert).toBe(false)
    expect(slot.hasAttribute('aria-hidden')).toBe(false)
    expect(container.querySelector('button')?.textContent).toBe('Clickable')
  })

  it('registers once and tears down cleanly under React StrictMode with target', () => {
    const canvasId = 'strict-mode-target-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    // SAFETY: renderer truthiness only.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const { engine } = makeMockGpuEngine()
    internal.setEngine(engine)
    mockPainted = true
    mockPaintCount = 1

    try {
      const target = createPageTarget()
      const pageHost = document.createElement('div')
      const mount = document.createElement('div')
      document.body.append(pageHost, mount)
      target.ref(pageHost)

      const root = createRoot(mount)
      roots.push(root)

      flushSync(() => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(Surface, { canvasId, exclusive: true, target, inScene: false, size: [160, 90] }, createElement('div', null, 'Strict')),
          ),
        )
      })
      expect(internal.surfaces.size).toBe(0)
      expect(pageHost.textContent).toContain('Strict')

      flushSync(() => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(Surface, { canvasId, exclusive: true, target, inScene: true, size: [160, 90] }, createElement('div', null, 'Strict')),
          ),
        )
      })
      expect(internal.surfaces.size).toBe(1)

      flushSync(() => {
        root.unmount()
      })
      expect(internal.surfaces.size).toBe(0)
      expect(sourceDisposeCount).toBe(sourceCreateCount)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })
})
