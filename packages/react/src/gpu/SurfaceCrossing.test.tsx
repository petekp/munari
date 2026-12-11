// @vitest-environment happy-dom
// WebGPU Surface crossing & lazy-resource lifecycle — verifies two-stage
// write-free lift, Stage-2 page hide, zero idle allocations, end-of-frame
// teardown (including degraded renderer=null), PageTarget DOM/focus moves,
// and workClaim drainage when transitioning back to the page.

import { StrictMode, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { createPageTarget } from '../primitives/pageTarget'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface, type SurfaceFrame, type ViewportState } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest } from './manifest'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, nowMs: elapsedMs, viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  surface.tick(frame)
  return frame.items
}

describe('WebGPU Surface crossing & lazy lifecycle', () => {
  const roots: Root[] = []
  let repaint: ReturnType<typeof vi.fn<(options?: { immediate?: boolean }) => void>>
  let capture: ReturnType<typeof makeCrossingTestCapture>['capture']

  beforeAll(async () => {
    await import('./finishLookup')
  })

  beforeEach(() => {
    repaint = vi.fn<(options?: { immediate?: boolean }) => void>()
    const fixture = makeCrossingTestCapture(repaint)
    capture = fixture.capture
    setCaptureEngine(fixture.engine)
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
    const engine = makeCrossingTestEngine({
      onUpload(gen, read) { uploaded = true; uploadedGen = gen; uploadedRead = read },
      uploaded: () => uploaded,
      uploadedGen: () => uploadedGen,
      uploadedRead: () => uploadedRead,
    })
    internal.setEngine(engine)

    capture.drawTrailsPaint = true
    capture.painted = true
    capture.paintCount = 1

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
        const [item] = drawItemsAt(surface, host.viewport, (i + 1) * 16)
        item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
      }
      expect(host.workClaims()).toBe(0)

      // Flip back to page (enters 'landing') and emit a trailing paint on the landing tick itself.
      flushSync(() => {
        root.render(
          createElement(Surface, { canvasId, inScene: false, size: [200, 120] }, createElement('div', null, 'Sheet')),
        )
      })
      capture.paintCount = 2
      expect(drawItemsAt(surface, host.viewport, 64)).toHaveLength(0)

      // Even if one extra tick runs in page phase, workClaims must be 0 and never stay stuck at 1.
      expect(drawItemsAt(surface, host.viewport, 80)).toHaveLength(0)
      expect(host.workClaims()).toBe(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  it.each([false, true])('keeps a finish and its texture paired until the HTML body uploads (draw trails paint: %s)', async trailsPaint => {
    const canvasId = 'material-body-' + String(trailsPaint)
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer } = stubRenderer()
    host.renderer = renderer
    let uploadedRead = -1
    internal.setEngine(makeCrossingTestEngine({
      onUpload(_gen, read) { uploadedRead = read }, uploaded: () => uploadedRead >= 0,
      uploadedGen: () => uploadedRead, uploadedRead: () => uploadedRead,
    }))
    capture.drawTrailsPaint = trailsPaint
    capture.painted = true
    capture.paintCount = 1
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const unlit = createManifestMaterial(renderer, unlitSurfaceManifest)
    await unlit.ready
    const body = createElement('div', { style: { background: 'var(--munari-body, green)' } }, 'Card')
    const surfaceProps = { canvasId, size: [120, 80] as const }
    try {
      flushSync(() => root.render(createElement(Surface, { ...surfaceProps, finish: { color: '#882211' } }, body)))
      const registered = [...internal.surfaces.values()][0]
      if (!registered || !capture.source) throw new Error('Missing registered Surface or its capture')
      let elapsed = 0
      const draw = () => {
        elapsed += 16
        const [item] = drawItemsAt(registered, host.viewport, elapsed)
        item?.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
        return item
      }
      const finishPipeline = await vi.waitFor(() => {
        const item = draw()
        const pipeline = item?.material.pipelineFor(true)
        if (!item?.colorWrite || !pipeline) throw new Error('Waiting for the colored finish to draw')
        return pipeline
      })
      draw()
      vi.spyOn(capture.source, 'nextRead').mockReturnValue(2)
      flushSync(() => root.render(createElement(Surface, { ...surfaceProps, materialFactory: { create: () => unlit } }, body)))
      expect(capture.source.element.style.getPropertyValue('--munari-body')).toBe('')
      expect(draw()?.material.pipelineFor(true)).toBe(finishPipeline)
      expect(uploadedRead).toBe(1)
      capture.paintCount = 2
      if (trailsPaint) {
        expect(draw()?.material.pipelineFor(true)).toBe(finishPipeline)
        expect(draw()?.material.pipelineFor(true)).toBe(finishPipeline)
        expect(uploadedRead).toBe(1)
        await new Promise(requestAnimationFrame)
      }
      expect(draw()?.material.pipelineFor(true)).toBe(unlit.pipelineFor(true))
      expect(uploadedRead).toBe(2)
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
    const engine = makeCrossingTestEngine(
      { onUpload() {}, uploaded: () => true, uploadedGen: () => 1, uploadedRead: () => 1, dispose: texDispose },
      geoDispose,
      matDispose,
    )
    internal.setEngine(engine)
    capture.painted = true
    capture.paintCount = 1

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: false, size: [200, 120] }, createElement('div', null, 'Idle')))
      })
      expect(capture.created).toBe(0)
      expect(internal.surfaces.size).toBe(0)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: true, size: [200, 120] }, createElement('div', null, 'Lifted')))
      })
      expect(capture.created).toBe(1)
      expect(internal.surfaces.size).toBe(1)

      const surface = [...internal.surfaces.values()][0]!
      // Stage-1 warm-up tick in 'lifting' must stay write-free.
      const [warmItem] = drawItemsAt(surface, host.viewport, 16)
      expect(warmItem?.colorWrite).toBe(false)
      warmItem?.onPassComplete?.({ colorWritten: false, triangles: 2 })

      // Frame-start promotion into 'gl' emits colorWrite: true and hides page slot only on Stage-2 receipt.
      const [drawItem] = drawItemsAt(surface, host.viewport, 32)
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
      drawItemsAt(surface, host.viewport, 48)
      internal.endRenderFrame()
      expect(slot.style.visibility).toBe('')
      expect(capture.disposed).toBe(1)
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

  it('retains the page while waiting and acquires only when the current canvas becomes ready', () => {
    const mount = document.createElement('div')
    document.body.append(mount)
    const root = createRoot(mount)
    roots.push(root)
    const hostA = getOrCreateGpuHost('host-switch-a')
    const hostB = getOrCreateGpuHost('host-switch-b')
    const intA = hostInternals.get(hostA)
    const intB = hostInternals.get(hostB)
    if (!intA || !intB) throw new Error('The test canvases have no hosts')
    const engine = makeCrossingTestEngine()
    const show = (canvasId: string, inScene: boolean) => flushSync(() => {
      root.render(createElement(Surface, { canvasId, inScene, placement: 'manual', size: [120, 80] }, createElement('input')))
    })

    show(hostA.id, true)
    const slot = mount.querySelector<HTMLElement>('[data-gpu-page-slot]')
    const input = slot?.querySelector('input')
    if (!slot || !input) throw new Error('The Surface did not mount its page input')
    input.focus()
    input.value = 'Retained before the renderer arrived'
    expect(capture.created).toBe(0)
    expect(intA.surfaces.size).toBe(0)

    show(hostA.id, false)
    expect(capture.disposed).toBe(0)
    show(hostA.id, true)
    show(hostB.id, true)
    expect(capture.created).toBe(0)
    expect(intB.surfaces.size).toBe(0)
    expect(slot.querySelector('input')).toBe(input)
    expect(document.activeElement).toBe(input)

    try {
      intA.setEngine(engine)
      hostA.renderer = stubRenderer().renderer
      flushSync(() => {
        for (const listener of intA.readyListeners) listener()
      })
      expect(capture.created).toBe(0)
      expect(intA.surfaces.size).toBe(0)

      intB.setEngine(engine)
      hostB.renderer = stubRenderer().renderer
      flushSync(() => {
        for (const listener of intB.readyListeners) listener()
      })
      expect(capture.created).toBe(1)
      expect(intA.surfaces.size).toBe(0)
      expect(intB.surfaces.size).toBe(1)
      expect(slot.inert).toBe(false)
      expect(slot.style.visibility).toBe('')
      expect(slot.querySelector('input')).toBe(input)
      expect(document.activeElement).toBe(input)
      expect(input.value).toBe('Retained before the renderer arrived')

      show(hostB.id, false)
      expect(capture.disposed).toBe(1)
      expect(intB.surfaces.size).toBe(0)
      expect(hostB.workClaims()).toBe(0)
    } finally {
      hostA.renderer = null
      hostB.renderer = null
      intA.setEngine(null)
      intB.setEngine(null)
    }
  })

  it('keeps page slot visible and interactive on rapid lift-then-abort before GPU receipt', () => {
    const canvasId = 'rapid-abort-test'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)!
    // SAFETY: renderer truthiness only.
    host.renderer = {} as NonNullable<typeof host.renderer>
    const engine = makeCrossingTestEngine()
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
    const engine = makeCrossingTestEngine()
    internal.setEngine(engine)
    capture.painted = true
    capture.paintCount = 1

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)

      flushSync(() => {
        root.render(createElement(Surface, { canvasId, inScene: true, size: [180, 100] }, createElement('div', null, 'Unmount')))
      })
      expect(capture.created).toBe(1)
      expect(internal.surfaces.size).toBe(1)

      flushSync(() => {
        root.unmount()
      })
      expect(capture.disposed).toBe(1)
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
    const engine = makeCrossingTestEngine()
    internal.setEngine(engine)
    capture.painted = true
    capture.paintCount = 1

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
      expect(capture.disposed).toBe(capture.created)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })
})
