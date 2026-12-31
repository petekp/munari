// @vitest-environment happy-dom
// WebGPU Surface refresh modes — defaults to `'auto'` (repaints React DOM
// mutations without ambient CSS animation churn), supports `'manual'` +
// `refreshKey`, and honors `CaptureEngine.honorsSurfaceLive` for `'live'`.

import { createElement, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, HOVER_ATTR, setCaptureEngine, type CaptureEngine, type DomTextureSource } from '@munari/core'
import { Surface } from './Surface'

describe('WebGPU Surface refresh modes', () => {
  const roots: Root[] = []
  let repaint: ReturnType<typeof vi.fn<(options?: { immediate?: boolean }) => void>>
  let setLiveSpy: ReturnType<typeof vi.fn<(live: boolean) => void>>
  let liveHistory: boolean[]
  let honorsLive = true

  beforeEach(() => {
    repaint = vi.fn<(options?: { immediate?: boolean }) => void>()
    setLiveSpy = vi.fn<(live: boolean) => void>()
    liveHistory = []
    honorsLive = true
    const engine: CaptureEngine = {
      name: 'snapdom',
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
          drawTrailsPaint: false,
          drawsBrowserPaint: false,
          setHostPainted() {},
          repaint,
          setLive: setLiveSpy,
          hearInput: () => () => {},
          swapContent: (swap) => { swap(); return false },
          scale: () => 1,
          rasterScale: () => [1, 1] as const,
          size: () => [w, h] as const,
          boxStore: () => [w, h] as const,
          paintPlacement: () => ({ origin: [0, 0], pitch: [1, 1], footprint: [1, 1] }),
          paintedSize: () => [w, h] as const,
          currentPaint: () => null,
          nextRead: () => 0,
          subscribePaint: () => () => {},
          subscribeRecut: () => () => {},
          setScale() {},
          setRasterScale() {},
          setSize: () => false,
          setPad: () => false,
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

  it('mounts non-exclusive portal child refs synchronously on initial client commit', () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    let commitHasChild = false
    function Probe() {
      const childRef = useRef<HTMLDivElement | null>(null)
      useLayoutEffect(() => {
        commitHasChild = Boolean(childRef.current)
      }, [])
      return createElement(
        Surface,
        { canvasId: 'commit1-portal-ref-test', exclusive: false, size: [120, 80] },
        createElement('div', { ref: childRef }, 'Portal Child'),
      )
    }
    flushSync(() => {
      root.render(createElement(Probe))
    })
    expect(commitHasChild).toBe(true)
  })

  it('keeps refresh="live" on the page when liveFallback="page" and the engine ignores live updates', async () => {
    honorsLive = false
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const presentations: (string | null)[] = []

    flushSync(() => {
      root.render(
        createElement(
          Surface,
          {
            canvasId: 'live-fallback-page-test',
            inScene: true,
            exclusive: false,
            size: [180, 100],
            refresh: 'live',
            liveFallback: 'page',
            onPresentationChange: (p) => presentations.push(p),
          },
          createElement('div', null, 'Animated'),
        ),
      )
    })
    await Promise.resolve()
    expect(liveHistory).toEqual([])
    expect(presentations).not.toContain('scene')

    honorsLive = true
    const containerNative = document.createElement('div')
    document.body.append(containerNative)
    const rootNative = createRoot(containerNative)
    roots.push(rootNative)

    flushSync(() => {
      rootNative.render(
        createElement(
          Surface,
          {
            canvasId: 'live-fallback-native-test',
            inScene: true,
            exclusive: false,
            size: [180, 100],
            refresh: 'live',
            liveFallback: 'page',
          },
          createElement('div', null, 'Animated native'),
        ),
      )
    })
    expect(liveHistory).toEqual([true])
  })
})
