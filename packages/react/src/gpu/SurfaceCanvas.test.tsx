// @vitest-environment happy-dom
// WebGPU SurfaceCanvas software-rendering policy — default `'page'` degrades
// cleanly before requesting a device on fallback adapters, while `'allow'`
// proceeds into renderer initialization.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { Surface } from './Surface'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'
import { SurfaceCanvas } from './SurfaceCanvas'
import { getOrCreateGpuHost, hostInternals } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuRenderer } from './webgpu'

function stubAdapter(isFallbackAdapter: boolean) {
  const requestDevice = vi.fn(async () => {
    throw new Error('stop after adapter check')
  })
  const adapter = {
    info: { isFallbackAdapter },
    features: new Set<string>(),
    limits: { maxTextureDimension2D: 8192 },
    requestDevice,
  }
  const requestAdapter = vi.fn(async () => adapter)
  vi.stubGlobal('navigator', { gpu: { requestAdapter } })
  return { requestAdapter, requestDevice }
}

describe('/gpu SurfaceCanvas softwareRendering', () => {
  const roots: Root[] = []

  beforeAll(async () => {
    await import('./gpuEngine')
  })

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    flushSync(() => {
      for (const root of roots.splice(0)) root.unmount()
    })
    setCaptureEngine(null)
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('releases observed layout elements when a browser without WebGPU unmounts the canvas', async () => {
    vi.stubGlobal('navigator', {})
    const observed = new Set<Element>()
    vi.stubGlobal('ResizeObserver', class {
      private readonly elements = new Set<Element>()

      observe(element: Element) {
        this.elements.add(element)
        observed.add(element)
      }

      disconnect() {
        for (const element of this.elements) observed.delete(element)
        this.elements.clear()
      }
    })
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => root.render(createElement(SurfaceCanvas, { id: 'no-webgpu' })))
    await vi.waitFor(() => expect(container.querySelector('canvas')?.style.display).toBe('none'))
    flushSync(() => root.render(null))
    expect([...observed]).toEqual([])
  })

  it('keeps the focused page input and skips capture on a fallback adapter under default "page"', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const createSource = vi.fn(() => {
      throw new Error('A skipped renderer must not create a capture source')
    })
    setCaptureEngine({
      name: 'snapdom',
      native: true,
      honorsSurfaceLive: true,
      available: () => true,
      refusal: 'unused',
      createSource,
    })
    const { requestAdapter, requestDevice } = stubAdapter(true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const statuses: SurfaceStatus[] = []

    flushSync(() => {
      root.render(
        createElement(
          SurfaceCanvas,
          { id: 'sw-skip' },
          createElement(Surface, { size: [200, 120], onStatusChange: status => statuses.push(status) }, createElement('input')),
        ),
      )
    })
    const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')
    const input = slot?.querySelector('input')
    if (!slot || !input) throw new Error('The Surface did not mount its page input')
    input.focus()
    input.value = 'Edited while waiting for the adapter'

    await vi.waitFor(() => {
      const canvases = container.querySelectorAll('canvas')
      expect(canvases.length).toBe(1)
      expect(canvases[0]?.style.display).toBe('none')
      expect(statuses.at(-1)).toMatchObject({
        requestedInScene: true, presentation: 'page', reason: 'software-rendering',
      })
    })

    expect(requestAdapter).toHaveBeenCalledTimes(1)
    expect(requestDevice).not.toHaveBeenCalled()
    expect(hostInternals.get(getOrCreateGpuHost('sw-skip'))?.surfaces.size).toBe(0)
    expect(createSource).not.toHaveBeenCalled()
    expect(slot.querySelector('input')).toBe(input)
    expect(slot.inert).toBe(false)
    expect(slot.style.visibility).toBe('')
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('Edited while waiting for the adapter')
    expect(warn.mock.calls.some((args) => String(args[0]).includes('Software GPU'))).toBe(true)
  })

  it('attempts device creation when softwareRendering="allow" or hardware adapter is present', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fallback = stubAdapter(true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(SurfaceCanvas, { id: 'sw-allow', softwareRendering: 'allow' }, createElement('div', null, 'Allow')),
      )
    })
    await vi.waitFor(() => expect(fallback.requestDevice).toHaveBeenCalledTimes(1))
    expect(fallback.requestAdapter).toHaveBeenCalledTimes(1)

    const hardware = stubAdapter(false)
    flushSync(() => {
      root.render(createElement(SurfaceCanvas, { key: 'hw-default', id: 'hw-default' }, createElement('div', null, 'HW')))
    })
    await vi.waitFor(() => expect(hardware.requestDevice).toHaveBeenCalledTimes(1))
    expect(hardware.requestAdapter).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  function installGpuStub() {
    class FakeGpuCanvasContext {
      configure = vi.fn()
      getCurrentTexture = vi.fn(() =>
        asGpu<GPUTexture>({
          width: 320,
          height: 240,
          createView: () => asGpu<GPUTextureView>({}),
        }),
      )
    }
    const lostResolvers: ((info: GPUDeviceLostInfo) => void)[] = []
    const devices: GPUDevice[] = []
    const requestDevice = vi.fn(async () => {
      const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
        lostResolvers.push(resolve)
      })
      const device = asGpu<GPUDevice>({
        limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
        addEventListener: vi.fn(),
        lost,
        pushErrorScope: vi.fn(),
        popErrorScope: vi.fn(async () => null),
        createBindGroupLayout: () => asGpu<GPUBindGroupLayout>({}),
        createBindGroup: () => asGpu<GPUBindGroup>({}),
        createSampler: () => asGpu<GPUSampler>({}),
        createTexture: () =>
          asGpu<GPUTexture>({ width: 1, height: 1, createView: () => asGpu<GPUTextureView>({}), destroy: vi.fn() }),
        createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy: vi.fn() }),
        createShaderModule: () => asGpu<GPUShaderModule>({}),
        createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
        createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}),
        createCommandEncoder: () =>
          asGpu<GPUCommandEncoder>({
            beginRenderPass: () =>
              asGpu<GPURenderPassEncoder>({
                setPipeline() {},
                setBindGroup() {},
                setIndexBuffer() {},
                setVertexBuffer() {},
                setViewport() {},
                draw() {},
                drawIndexed() {},
                end() {},
              }),
            finish: () => asGpu<GPUCommandBuffer>({}),
          }),
        queue: asGpu<GPUQueue>({ writeBuffer: vi.fn(), submit: vi.fn(), onSubmittedWorkDone: async () => {} }),
        destroy: vi.fn(),
      })
      devices.push(device)
      return device
    })
    const adapter = asGpu<GPUAdapter>({
      info: asGpu<GPUAdapterInfo>({ isFallbackAdapter: false }),
      features: asGpu<GPUSupportedFeatures>({ has: () => false }),
      limits: asGpu<GPUSupportedLimits>({ maxTextureDimension2D: 8192 }),
      requestDevice,
    })
    vi.stubGlobal('GPUCanvasContext', FakeGpuCanvasContext)
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: async () => adapter,
        getPreferredCanvasFormat: () => 'bgra8unorm' as const,
      },
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => asGpu<RenderingContext>(new FakeGpuCanvasContext()),
    )
    return { lostResolvers, devices, requestDevice }
  }

  it('disposes the lost renderer on device.lost', async () => {
    const { lostResolvers, devices, requestDevice } = installGpuStub()
    const disposedHooks: number[] = []
    const readyRenderers: GpuRenderer[] = []
    const onReady = (r: GpuRenderer) => {
      readyRenderers.push(r)
      const id = readyRenderers.length
      r.onDispose(() => disposedHooks.push(id))
    }

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(createElement(SurfaceCanvas, { id: 'loss-dispose-test', onReady }))
    })

    await vi.waitFor(() => expect(readyRenderers).toHaveLength(1))
    lostResolvers[0]?.(asGpu<GPUDeviceLostInfo>({ reason: 'unknown', message: 'gpu reset' }))

    await vi.waitFor(() => expect(readyRenderers).toHaveLength(2))
    expect(requestDevice).toHaveBeenCalledTimes(2)
    expect(disposedHooks).toContain(1)
    expect(devices[0]?.destroy).toHaveBeenCalledTimes(1)
  })

  it.each(['onRendererLost', 'onStatusChange'])('recovers on device.lost when %s throws', async (throwing) => {
    const { lostResolvers, requestDevice } = installGpuStub()
    const readyRenderers: GpuRenderer[] = []
    const boom = new Error('callback boom')
    const fail = (name: string) => {
      if (name === throwing) throw boom
    }
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(SurfaceCanvas, {
          id: 'loss-callback-throw-test',
          onReady: (r) => readyRenderers.push(r),
          onRendererLost: () => fail('onRendererLost'),
        }, createElement(Surface, { size: [200, 120], onStatusChange: () => fail('onStatusChange') }, createElement('input'))),
      )
    })

    await vi.waitFor(() => expect(readyRenderers).toHaveLength(1))
    lostResolvers[0]?.(asGpu<GPUDeviceLostInfo>({ reason: 'unknown', message: 'gpu reset' }))

    await vi.waitFor(() => expect(readyRenderers).toHaveLength(2))
    await Promise.resolve()
    expect(requestDevice).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledWith(boom)
  })

  it('reschedules an always frameloop when render throws synchronously', async () => {
    installGpuStub()
    const rafQueue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const readyRenderers: GpuRenderer[] = []

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(SurfaceCanvas, {
          id: 'render-throw-reschedule-test',
          frameloop: 'always',
          onReady: (r) => readyRenderers.push(r),
        }),
      )
    })

    await vi.waitFor(() => expect(readyRenderers).toHaveLength(1))
    await vi.waitFor(() => expect(rafQueue.length).toBeGreaterThan(0))

    const renderer = readyRenderers[0]
    if (!renderer) throw new Error('expected renderer to be ready')
    const originalRender = renderer.render
    const renderSpy = vi.spyOn(renderer, 'render').mockImplementationOnce(() => {
      throw new Error('sync render boom')
    })

    const firstFrame = rafQueue.pop()
    if (!firstFrame) throw new Error('expected a queued animation frame')
    rafQueue.length = 0
    expect(() => firstFrame(16)).toThrow('sync render boom')

    // Drain every rAF scheduled during the throwing frame: only SurfaceCanvas's
    // loop reschedule invokes renderer.render again (previousMesh also queues a rAF).
    renderSpy.mockImplementation(originalRender)
    const followUps = rafQueue.splice(0)
    for (const cb of followUps) cb(32)
    expect(renderSpy).toHaveBeenCalledTimes(2)
  })
})
