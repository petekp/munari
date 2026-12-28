// @vitest-environment happy-dom

import { createElement, createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface, type SurfaceFrame, type ViewportState } from './host'
import { createFrameTail, drawSurfaceFrame, tickSurfaces } from './gpuEngine'
import { stubRenderer } from './gpuTestDoubles'
import { Surface, type SurfaceTexture } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  vi.spyOn(performance, 'now').mockReturnValue(elapsedMs)
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, nowMs: elapsedMs, viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
  tickSurfaces(frame, [surface])
  return frame.items
}

interface FakeAnimation {
  playState: AnimationPlayState
  currentTime: number | null
  readonly timeline: { currentTime: number }
  readonly playbackRate: number
  readonly animationName: string
  pause(): void
  play(): void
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
        for (const complete of samplingDraws.splice(0)) complete({ colorWritten, triangles: 2 }, 'sampler')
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

  it('lands live content of a Surface drawn nowhere in the scene at the pose of the capture its sampling draw showed', () => {
    const timeline = { currentTime: 1000 }
    const slide: FakeAnimation = {
      playState: 'running', currentTime: 300, timeline, playbackRate: 1, animationName: 'slide',
      pause() { this.playState = 'paused' }, play() { this.playState = 'running' },
    }
    const animations = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations')
    const documentTimeline = Object.getOwnPropertyDescriptor(document, 'timeline')
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value(this: Element, options?: { subtree?: boolean }) {
        const elements = options?.subtree ? [this, ...this.querySelectorAll('*')] : [this]
        return elements.some(element => element.className === 'moving-bar') ? [slide] : []
      },
    })
    Object.defineProperty(document, 'timeline', { configurable: true, value: timeline })
    const canvasId = 'sampled-live-surface'
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer, samplingDraws } = stubRenderer()
    host.renderer = renderer
    internal.setEngine(makeCrossingTestEngine({
      onUpload() {}, uploaded: () => true, uploadedGen: () => 1, uploadedRead: () => 1, uploadedReadAt: () => 900,
    }))
    capture.painted = true
    capture.paintCount = 1
    const texture = createRef<SurfaceTexture>()
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const render = (inScene: boolean) => flushSync(() => {
      root.render(createElement(
        Surface,
        { canvasId, size: [200, 120], drawInScene: false, refresh: 'live', inScene, textureRef: texture },
        createElement('div', null, createElement('span', { className: 'moving-bar' })),
      ))
    })
    try {
      render(true)
      const surface = [...internal.surfaces.values()][0]
      const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')
      if (!surface || !slot) throw new Error('Missing registered Surface or its page slot')
      const sample = () => {
        texture.current?.getView(renderer)
        for (const complete of samplingDraws.splice(0)) complete({ colorWritten: true, triangles: 2 }, 'sampler')
      }
      let t = 16
      for (; t <= 560; t += 16) drawItemsAt(surface, host.viewport, t)
      sample()
      drawItemsAt(surface, host.viewport, t)
      t += 16
      sample()
      expect(slot.style.visibility).toBe('hidden')
      slide.playState = 'running'
      slide.currentTime = 300
      render(false)
      for (let end = t + 1000; t <= end && slot.style.visibility === 'hidden'; t += 16) {
        drawItemsAt(surface, host.viewport, t)
        sample()
      }
      expect(slot.style.visibility).toBe('')
      expect(slide.currentTime).toBe(200)
    } finally {
      host.renderer = null
      internal.setEngine(null)
      if (animations) Object.defineProperty(Element.prototype, 'getAnimations', animations)
      else Reflect.deleteProperty(Element.prototype, 'getAnimations')
      if (documentTimeline) Object.defineProperty(document, 'timeline', documentTimeline)
      else Reflect.deleteProperty(document, 'timeline')
    }
  })

  it('lends the capture of a drawn Surface to another material, placing its box in the texture, without making that material its presenter', () => {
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
      share: ([w, h]) => [w / 250, h / 160], origin: () => [0.1, 0.125],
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
      expect(texture.current.boxRect()).toBeNull()

      expect(drawItemsAt(surface, host.viewport, 16)).toHaveLength(1)
      expect(texture.current.ready()).toBe(true)
      expect(texture.current.getView(renderer)).not.toBeNull()
      expect(texture.current.boxRect()).toEqual([0.1, 0.125, 0.8, 0.75])
      expect(texture.current.getView(other)).toBeNull()
      expect(samplingDraws).toHaveLength(0)
    } finally {
      host.renderer = null
      internal.setEngine(null)
    }
  })

  function mountSamplingPair(canvasId: string) {
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    const { renderer } = stubRenderer()
    const drawing = Object.assign(renderer, { render() {} })
    host.renderer = drawing
    const engine = makeCrossingTestEngine()
    internal.setEngine({
      ...engine,
      createGpuSurfaceTexture: (...args: Parameters<typeof engine.createGpuSurfaceTexture>) => {
        const texture = engine.createGpuSurfaceTexture(...args)
        let uploaded = false
        return { ...texture, syncUpload() { uploaded = true }, uploaded: () => uploaded, origin: () => [0.1, 0.125] as const, share: ([w, h]: readonly [number, number]) => [w / 250, h / 160] as const }
      },
    })
    capture.painted = true
    capture.paintCount = 1
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const draw = (elapsedMs: number) => {
      vi.spyOn(performance, 'now').mockReturnValue(elapsedMs)
      drawSurfaceFrame(host, drawing, 16, elapsedMs, createFrameTail())
    }
    const release = () => {
      host.renderer = null
      internal.setEngine(null)
    }
    return { host, internal, drawing, root, draw, release }
  }

  it.each([
    { order: 'sampler first', lenderDrawn: true },
    { order: 'lender first', lenderDrawn: true },
    { order: 'sampler first', lenderDrawn: false },
    { order: 'lender first', lenderDrawn: false },
  ])("shows a sampler's onFrame the lender's texture as the frame's draws sample it ($order, lender drawn in scene: $lenderDrawn)", ({ order, lenderDrawn }) => {
    const pair = mountSamplingPair(`sampling-${order}-${lenderDrawn}`)
    const lent = createRef<SurfaceTexture>()
    const seen: { ready: boolean; boxRect: readonly number[] | null }[] = []
    const onFrame = () => { seen.push({ ready: lent.current?.ready() ?? false, boxRect: lent.current?.boxRect() ?? null }) }
    const sampler = createElement(Surface, { key: 'sampler', canvasId: `sampling-${order}-${lenderDrawn}`, size: [100, 60], onFrame }, createElement('div', null, 'Sampler'))
    const lender = createElement(Surface, { key: 'lender', canvasId: `sampling-${order}-${lenderDrawn}`, size: [200, 120], textureRef: lent, drawInScene: lenderDrawn }, createElement('div', null, 'Lender'))
    try {
      flushSync(() => { pair.root.render(order === 'sampler first' ? [sampler, lender] : [lender, sampler]) })
      expect(pair.internal.surfaces.size).toBe(2)
      pair.draw(16)
      expect(lent.current?.getView(pair.drawing)).not.toBeNull()
      expect(seen).toEqual([{ ready: true, boxRect: [0.1, 0.125, 0.8, 0.75] }])
    } finally {
      pair.release()
    }
  })

  it('draws nothing for a Surface that an earlier onFrame took out of the scene within the frame', () => {
    const canvasId = 'taken-out-mid-frame'
    const pair = mountSamplingPair(canvasId)
    const laterFrames: number[] = []
    const render = (laterDrawn: boolean, onFrame?: () => void) => {
      pair.root.render([
        createElement(Surface, { key: 'earlier', canvasId, size: [100, 60], onFrame }, createElement('div', null, 'Earlier')),
        createElement(Surface, { key: 'later', canvasId, size: [200, 120], drawInScene: laterDrawn, onFrame: () => { laterFrames.push(1) } }, createElement('div', null, 'Later')),
      ])
    }
    try {
      flushSync(() => { render(true, () => { flushSync(() => { render(false) }) }) })
      pair.draw(16)
      expect(laterFrames).toEqual([])
    } finally {
      pair.release()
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
