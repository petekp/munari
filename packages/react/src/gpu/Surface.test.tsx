// @vitest-environment happy-dom
// WebGPU Surface refreshKey — external DOM/style mutations inside a non-`live`
// Surface trigger an immediate source repaint only when `refreshKey` changes.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine, type DomTextureSource } from '@munari/core'
import { Surface } from './Surface'

describe('WebGPU Surface refreshKey', () => {
  const roots: Root[] = []
  let repaint: ReturnType<typeof vi.fn<(options?: { immediate?: boolean }) => void>>

  beforeEach(() => {
    repaint = vi.fn<(options?: { immediate?: boolean }) => void>()
    const engine: CaptureEngine = {
      name: 'mock-gpu-surface-test',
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
          repaint,
          setLive() {},
          hearInput: () => () => {},
          scale: () => 1,
          rasterScale: () => [1, 1] as const,
          size: () => [w, h] as const,
          paintedSize: () => [w, h] as const,
          currentPaint: () => null,
          nextRead: () => 1,
          subscribePaint: () => () => {},
          setScale() {},
          setRasterScale() {},
          setSize: () => false,
          resettle() {},
          painted: () => false,
          paintCount: () => 0,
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

  it('repaints immediately only when refreshKey changes after mount', () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-key-test',
          size: [200, 120],
          refreshKey: 'crimson',
        }, createElement('div', null, 'Card')),
      )
    })
    expect(repaint).not.toHaveBeenCalled()

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-key-test',
          size: [200, 120],
          refreshKey: 'crimson',
        }, createElement('div', null, 'Card')),
      )
    })
    expect(repaint).not.toHaveBeenCalled()

    flushSync(() => {
      root.render(
        createElement(Surface, {
          canvasId: 'refresh-key-test',
          size: [200, 120],
          refreshKey: 'holographic',
        }, createElement('div', null, 'Card')),
      )
    })
    expect(repaint).toHaveBeenCalledTimes(1)
    expect(repaint).toHaveBeenCalledWith({ immediate: true })
  })
})
