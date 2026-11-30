// @vitest-environment happy-dom
// Frameloop stability plus software-renderer gating on Three's SurfaceCanvas.
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { RootState } from '@react-three/fiber'
import { settleFrameloop, startSurfaceRenderer } from './SurfaceCanvas'
import { RendererStartBoundary, SoftwareRendererSkippedError } from './surfaceRendererStart'
import { SOFTWARE_RENDERING_SKIPPED_REASON } from './surfaceSupport'

type FrameClock = Pick<RootState, 'frameloop' | 'setFrameloop'> & { elapsedTime: number }

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('asks R3F for a frameloop mode only when the mode changes', () => {
  const state: FrameClock = {
    frameloop: 'demand',
    elapsedTime: 120,
    setFrameloop(mode: 'always' | 'demand' | 'never' = 'always') {
      state.frameloop = mode
      state.elapsedTime = 0
    },
  }
  settleFrameloop(state, 'demand')
  settleFrameloop(state, 'demand')
  expect(state.elapsedTime).toBe(120)
  settleFrameloop(state, 'always')
  expect(state.frameloop).toBe('always')
  state.elapsedTime = 75
  settleFrameloop(state, 'always')
  expect(state.elapsedTime).toBe(75)
  settleFrameloop(state, 'demand')
  expect(state.frameloop).toBe('demand')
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
  const onSkipWebgpu = vi.fn()
  await expect(
    startSurfaceRenderer(undefined, canvas, { canvas }, 'page', onSkipWebgpu),
  ).rejects.toBeInstanceOf(SoftwareRendererSkippedError)
  expect(onSkipWebgpu).toHaveBeenCalledTimes(1)

  vi.stubGlobal('navigator', {})
  const getContextSpy = vi.fn(() => null)
  Object.defineProperty(canvas, 'getContext', { configurable: true, value: getContextSpy })
  const onSkipWebgl = vi.fn()
  await expect(
    startSurfaceRenderer(undefined, canvas, { canvas, antialias: false }, 'page', onSkipWebgl),
  ).rejects.toBeInstanceOf(SoftwareRendererSkippedError)
  expect(getContextSpy).toHaveBeenCalledWith(
    'webgl2',
    expect.objectContaining({ failIfMajorPerformanceCaveat: true }),
  )
  expect(onSkipWebgl).toHaveBeenCalledTimes(1)
})

it('catches SoftwareRendererSkippedError cleanly without calling global reportError', () => {
  const report = vi.fn()
  vi.stubGlobal('reportError', report)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  function ThrowSkip(): null {
    throw new SoftwareRendererSkippedError(SOFTWARE_RENDERING_SKIPPED_REASON)
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    flushSync(() => {
      root.render(createElement(RendererStartBoundary, null, createElement(ThrowSkip)))
    })
    expect(container.innerHTML).toBe('')
    expect(report).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  } finally {
    flushSync(() => root.unmount())
    warn.mockRestore()
    errSpy.mockRestore()
  }
})
