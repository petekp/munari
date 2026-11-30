// @vitest-environment happy-dom
// WebGPU SurfaceCanvas software-rendering policy — default `'page'` degrades
// cleanly before requesting a device on fallback adapters, while `'allow'`
// proceeds into renderer initialization.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type DomTextureSource } from '@munari/core'
import { Surface } from './Surface'
import { SurfaceCanvas } from './SurfaceCanvas'
import { getOrCreateGpuHost, hostInternals } from './host'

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

  it('skips gpuEngine, hides canvas, and tears down Surface sources on fallback adapters under default "page"', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const disposeSource = vi.fn()
    setCaptureEngine({
      name: 'mock-gpu-canvas-test',
      native: true,
      honorsSurfaceLive: true,
      available: () => true,
      refusal: 'unused',
      createSource(content, w, h) {
        const host = document.createElement('div')
        const element = content instanceof HTMLElement ? content : document.createElement('div')
        host.append(element)
        const source: DomTextureSource = {
          sourceId: 1,
          canvas: document.createElement('canvas'),
          host,
          element,
          drawTrailsPaint: false,
          setHostPainted() {},
          repaint() {},
          setLive() {},
          hearInput: () => () => {},
          scale: () => 1,
          rasterScale: () => [1, 1] as const,
          size: () => [w, h] as const,
          paintedSize: () => [w, h] as const,
          currentPaint: () => null,
          nextRead: () => 0,
          subscribePaint: () => () => {},
          setScale() {},
          setRasterScale() {},
          setSize: () => false,
          resettle() {},
          painted: () => false,
          paintCount: () => 0,
          dispose() {
            disposeSource()
            element.remove()
            host.remove()
          },
        }
        return source
      },
    })
    const { requestAdapter, requestDevice } = stubAdapter(true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(
          SurfaceCanvas,
          { id: 'sw-skip' },
          createElement(Surface, { size: [200, 120] }, createElement('div', null, 'Page')),
        ),
      )
    })
    await vi.waitFor(() => {
      const canvases = container.querySelectorAll('canvas')
      expect(canvases.length).toBe(1)
      expect(canvases[0]?.style.display).toBe('none')
    })

    expect(requestAdapter).toHaveBeenCalledTimes(1)
    expect(requestDevice).not.toHaveBeenCalled()
    expect(hostInternals.get(getOrCreateGpuHost('sw-skip'))?.surfaces.size).toBe(0)
    expect(disposeSource).toHaveBeenCalledTimes(1)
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
})
