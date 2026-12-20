// @vitest-environment happy-dom
// Software-renderer gating on Three's SurfaceCanvas.
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { startSurfaceRenderer } from './SurfaceCanvas'
import { RendererStartBoundary, RendererStartError, SoftwareRendererSkippedError } from './surfaceRendererStart'
import type { SurfaceRefusalCode } from './surfaceStatus'

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('rejects fallback WebGPU and caveated WebGL 2 renderers under default softwareRendering="page"', async () => {
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: vi.fn(async () => ({
        limits: { maxTextureDimension2D: 8192 },
        info: { isFallbackAdapter: true },
      })),
    },
  })
  const canvas = document.createElement('canvas')
  await expect(
    startSurfaceRenderer(undefined, canvas, { canvas }, 'page'),
  ).rejects.toBeInstanceOf(SoftwareRendererSkippedError)

  vi.stubGlobal('navigator', {})
  const softwareContext = { getExtension: () => ({ loseContext: () => {} }) }
  const getContextSpy = vi.fn((_type: string, attributes?: WebGLContextAttributes) =>
    attributes?.failIfMajorPerformanceCaveat ? null : softwareContext)
  const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: getContextSpy })
  try {
    await expect(
      startSurfaceRenderer(undefined, document.createElement('canvas'), { canvas, antialias: false }, 'page'),
    ).rejects.toBeInstanceOf(SoftwareRendererSkippedError)
    expect(getContextSpy).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ failIfMajorPerformanceCaveat: true }),
    )
  } finally {
    if (original) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original)
  }
})

it('refuses with renderer-unavailable, not a software skip, when the browser has no WebGPU and no WebGL 2 under softwareRendering="page"', async () => {
  vi.stubGlobal('navigator', {})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const start = startSurfaceRenderer(undefined, document.createElement('canvas'), { canvas: document.createElement('canvas') }, 'page')
  await expect(start).rejects.toBeInstanceOf(RendererStartError)
  await expect(start).rejects.not.toBeInstanceOf(SoftwareRendererSkippedError)
  await expect(start).rejects.toHaveProperty('reason', 'renderer-unavailable')
})

function renderThrowing(error: Error) {
  const refused: SurfaceRefusalCode[] = []
  function Throw(): null {
    throw error
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => {
    root.render(<RendererStartBoundary onRefused={(reason) => { refused.push(reason) }}><Throw /></RendererStartBoundary>)
  })
  return { refused, html: container.innerHTML, unmount: () => flushSync(() => root.unmount()) }
}

it('refuses a skipped software renderer with software-rendering and reports no error', () => {
  const report = vi.fn()
  vi.stubGlobal('reportError', report)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const run = renderThrowing(new SoftwareRendererSkippedError())
  try {
    expect(run.refused).toEqual(['software-rendering'])
    expect(run.html).toBe('')
    expect(report).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  } finally {
    run.unmount()
  }
})

it('refuses a renderer that could not start with renderer-unavailable and reports the error', () => {
  const report = vi.fn()
  vi.stubGlobal('reportError', report)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const failure = new RendererStartError('no WebGPU adapter and no WebGL 2')
  const run = renderThrowing(failure)
  try {
    expect(run.refused).toEqual(['renderer-unavailable'])
    expect(run.html).toBe('')
    expect(report).toHaveBeenCalledWith(failure)
  } finally {
    run.unmount()
  }
})
