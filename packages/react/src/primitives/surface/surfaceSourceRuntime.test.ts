// @vitest-environment happy-dom
// Source runtime lifecycle — one texture, one adopted node, and a hard stop.
//
// A continuous paint loop that survives dispose leaks both work and its DOM
// tree. A texture replaced during resize gives every material a stale map.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as THREE from 'three'
import { createRasterizedSource, setCaptureEngine, type CaptureEngine, type DomTextureSource } from '@munari/core'
import { createSurfaceSourceRuntime } from './surfaceSourceRuntime'
import { createSurfaceStore } from './surfaceHandle'

type SourceRetouches = NonNullable<DomTextureSource['retouches']>

interface StubCaptureCanvas extends HTMLCanvasElement {
  requestPaint: () => void
  onpaint: (() => void) | null
  layoutSubtree: boolean
}

function completePaint(canvas: HTMLCanvasElement) {
  // SAFETY: beforeEach installs the HTML-in-canvas properties used by every source.
  const host = canvas as StubCaptureCanvas
  host.onpaint?.()
}

let requests = 0
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext

beforeEach(() => {
  requests = 0
  class Context2D {
    drawElementImage() {}
  }
  vi.stubGlobal('CanvasRenderingContext2D', Context2D)
  // SAFETY: the next three assignments install exactly these HTML-in-canvas properties
  // on happy-dom's canvas prototype before any source is created.
  const prototype = HTMLCanvasElement.prototype as StubCaptureCanvas
  prototype.requestPaint = () => {
    requests += 1
  }
  prototype.onpaint = null
  prototype.layoutSubtree = false
  originalGetContext = HTMLCanvasElement.prototype.getContext
  const context = {
    setTransform() {},
    clearRect() {},
    drawElementImage() {},
    drawImage() {},
  }
  // SAFETY: the runtime asks only for a 2D context and only calls the four
  // methods above. Other context IDs return null, as a browser may.
  HTMLCanvasElement.prototype.getContext = ((id: string) =>
    id === '2d' ? context : null) as typeof HTMLCanvasElement.prototype.getContext
})

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('a source runtime', () => {
  it('keeps one texture through resize, and stops working on teardown', () => {
    const adopted = document.createElement('section')
    const runtime = createSurfaceSourceRuntime({
      label: 'resize-and-teardown',
      content: adopted,
      size: [200, 100],
      resolution: 1,
      pixelRatio: 1,
      onError: (error) => {
        throw error
      },
    })
    const texture = runtime.texture()
    expect(texture).not.toBeNull()
    expect(adopted.parentElement?.parentElement?.tagName).toBe('CANVAS')
    runtime.setSize([420, 210])
    runtime.frame()
    expect(runtime.texture()).toBe(texture)
    const beforeDispose = requests
    runtime.dispose()
    expect(adopted.parentElement).toBeNull()
    expect(runtime.texture()).toBeNull()
    expect(runtime.frame()).toBe(false)
    expect(requests).toBe(beforeDispose)
  })
})

it('retains page density through a draw and a renewed claim, then follows the remaining presenters', async () => {
 const runtime=createSurfaceSourceRuntime({content:document.createElement('div'),size:[200,100],resolution:'auto',pixelRatio:2,onError:error=>{throw error}})
 runtime.proposeRaster(1,[2.4,1.7]);runtime.proposeRaster(2,[2,3])
 expect(runtime.source.rasterScale()).toEqual([2.4,3])
 runtime.setPageRaster([4, 4])
 runtime.setPageRaster(null)
 expect(runtime.source.rasterScale()).toEqual([4, 4])
 runtime.setPageRaster([3, 2])
 await Promise.resolve()
 expect(runtime.source.rasterScale()).toEqual([3, 3])
 runtime.setPageRaster(null)
 await Promise.resolve()
 expect(runtime.source.rasterScale()).toEqual([2.4, 3])
 runtime.proposeRaster(2,null)
 expect(runtime.source.rasterScale()).toEqual([2.4,1.7])
 runtime.proposeRaster(1,null)
 runtime.setPixelRatio(3)
 expect(runtime.source.rasterScale()).toEqual([3,3])
 runtime.dispose()
})
// Trilinear filtering blends in a half-resolution mip once the footprint
// passes 1:1, which blurs text at reading range. Near tiers sample without
// mipmaps. Far tiers and pinned resolutions keep them.
it('allocates mipmaps only for a far tier or a pinned resolution', () => {
  const options = { content: document.createElement('div'), size: [200, 100] as const, pixelRatio: 1, onError: (error: Error) => { throw error } }
  const runtime = createSurfaceSourceRuntime({ ...options, resolution: 'auto' })
  const texture = runtime.texture()
  if (!texture) throw new Error('The runtime made no texture')
  const filter = () => [texture.generateMipmaps, texture.minFilter]
  expect(filter()).toEqual([false, THREE.LinearFilter])
  runtime.proposeRaster(1, [0.5, 0.5])
  expect(filter()).toEqual([true, THREE.LinearMipmapLinearFilter])
  runtime.proposeRaster(1, [2, 2])
  expect(filter()).toEqual([false, THREE.LinearFilter])
  runtime.dispose()

  const pinned = createSurfaceSourceRuntime({ ...options, resolution: 2 })
  expect(pinned.texture()?.generateMipmaps).toBe(true)
  pinned.dispose()
})
it('cuts an unasked auto capture at the exact device scale and a range on its tier list',()=>{
 const runtime=createSurfaceSourceRuntime({content:document.createElement('div'),size:[200,100],resolution:'auto',pixelRatio:1.25,onError:error=>{throw error}})
 expect(runtime.source.rasterScale()).toEqual([1.25,1.25])
 runtime.setPixelRatio(1.75)
 expect(runtime.source.rasterScale()).toEqual([1.75,1.75])
 runtime.dispose()
 const ranged=createSurfaceSourceRuntime({content:document.createElement('div'),size:[200,100],resolution:[1,2],pixelRatio:1.25,onError:error=>{throw error}})
 expect(ranged.source.rasterScale()).toEqual([1.5,1.5])
 ranged.dispose()
})
it('keeps an explicit resolution pin when display density changes',()=>{
 const runtime=createSurfaceSourceRuntime({content:document.createElement('div'),size:[200,100],resolution:1,pixelRatio:2,onError:error=>{throw error}})
 runtime.proposeRaster(1,[3,2]);runtime.setPixelRatio(3)
 expect(runtime.source.rasterScale()).toEqual([1,1])
 runtime.dispose()
})

// A texture's version moves once per upload the runtime arms. No other check
// counts them: an upload too many costs a copy nobody sees, and an upload too
// few leaves a late draw out of the texture.
describe('uploads after one paint', () => {
  const options = {
    content: document.createElement('div'),
    size: [200, 100],
    resolution: 1,
    pixelRatio: 1,
    onError: (error: Error) => {
      throw error
    },
  } as const

  /** Frames until the settle has run and nothing is owed. */
  const rest = (runtime: ReturnType<typeof createSurfaceSourceRuntime>) => {
    for (let i = 0; i < 12; i++) runtime.frame()
  }

  it.each(['retry', 'cancel and retry', 'reverse a landing'])('keeps the page past the timeout until the replacement draws a fresh upload on %s', (path) => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    onTestFinished(() => { vi.restoreAllMocks() })
    const runtime = createSurfaceSourceRuntime({ ...options, content: document.createElement('div') })
    onTestFinished(() => runtime.dispose())
    const texture = runtime.texture()
    if (!texture) throw new Error('Missing Surface texture')
    const store = createSurfaceStore()
    store.acquire(1)
    store.declarePresentation('page')
    store.declarePresentation('canvas')
    store.publishPart('card', { id: 'card', runtime, size: options.size, live: false, captureRoot: null, pageRoot: null })
    store.registerPresenter('mesh')
    const draw = () => {
      store.prove('mesh', store.readinessLifetime(), store.epoch(), 'card')
      store.present('mesh', store.epoch())
    }
    const upload = () => {
      completePaint(runtime.source.canvas)
      runtime.frame()
      texture.onUpdate?.(texture)
    }
    store.request('canvas')
    upload()
    draw()
    store.tick(16)
    draw()
    expect(store.getStatus().presentation).toBe('scene')
    if (path === 'reverse a landing') store.request('page')
    store.setRendererAvailable(false)
    if (path === 'cancel and retry') store.request('page')
    if (path !== 'retry') {
      expect(store.isFrozen()).toBe(false)
      store.request('canvas')
    }
    store.setRendererAvailable(true)
    store.registerPresenter('film')
    store.prove('film', store.readinessLifetime(), store.epoch())
    store.tick(16)
    now += 1000
    texture.onUpdate?.(texture)
    draw()
    store.tick(16)
    draw()
    expect(store.getStatus().presentation).toBe('page')
    expect(store.canBorrowLiveNode()).toBe(false)
    expect(store.hasProtocolWork()).toBe(false)
    store.subscribeHold(() => {
      if (store.holdsPage() && store.canBorrowLiveNode()) store.captureLiveNode('card')
    })
    upload()
    store.tick(16)
    expect(store.canBorrowLiveNode()).toBe(false)
    draw()
    expect(store.getStatus().presentation).toBe('page')
    store.tick(16)
    expect(store.canBorrowLiveNode()).toBe(true)
    draw()
    expect(store.getStatus().presentation).toBe('page')
    upload()
    store.tick(16)
    expect(store.getStatus().presentation).toBe('page')
    store.present('film', store.epoch())
    draw()
    expect(store.getStatus().presentation).toBe('scene')
  })

  it('uploads again on the next frame when the draw can trail the paint, dating both uploads by that paint', () => {
    const timeline = { currentTime: 100 }
    Object.defineProperty(document, 'timeline', { configurable: true, value: timeline })
    onTestFinished(() => { Reflect.deleteProperty(document, 'timeline') })
    const runtime = createSurfaceSourceRuntime({ ...options, content: document.createElement('div') })
    completePaint(runtime.source.canvas)
    rest(runtime)
    const texture = runtime.texture()!
    const version = texture.version

    timeline.currentTime = 200
    runtime.repaint()
    completePaint(runtime.source.canvas)
    runtime.frame()
    texture.onUpdate?.(texture)
    expect(texture.version).toBe(version + 1)
    expect(runtime.uploadedReadAt()).toBe(200)
    runtime.frame()
    texture.onUpdate?.(texture)
    expect(texture.version).toBe(version + 2)
    expect(runtime.uploadedReadAt()).toBe(200)
    expect(runtime.frame()).toBe(false)
    expect(texture.version).toBe(version + 2)
    runtime.dispose()
  })

  const drain = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  }

  const rasterEngine = (retouches?: SourceRetouches): CaptureEngine => {
    // Every reading is later than the gap the engine leaves between captures.
    let now = 0
    return {
      name: 'snapdom',
      native: false,
      honorsSurfaceLive: false,
      available: () => true,
      createSource: (content, width, height, sourceOptions) => {
        const source = createRasterizedSource(
          () => Promise.resolve(document.createElement('canvas')),
          'snapdom',
          content,
          width,
          height,
          sourceOptions,
          { now: () => (now += 1000), wait: () => () => {}, afterFrame: (run) => { queueMicrotask(run); return () => {} } },
        )
        return retouches ? { ...source, retouches } : source
      },
      refusal: 'fake-raster needs a document',
    }
  }

  it('uploads once when the image was drawn before the paint was counted', async () => {
    setCaptureEngine(rasterEngine())
    const runtime = createSurfaceSourceRuntime({ ...options, content: document.createElement('div') })
    try {
      await drain()
      rest(runtime)
      await drain()
      rest(runtime)
      const texture = runtime.texture()!
      const version = texture.version
      const painted = runtime.source.paintCount()

      runtime.repaint()
      await drain()
      expect(runtime.source.paintCount()).toBe(painted + 1)
      runtime.frame()
      expect(texture.version).toBe(version + 1)
      expect(runtime.frame()).toBe(false)
      expect(texture.version).toBe(version + 1)
    } finally {
      runtime.dispose()
      setCaptureEngine(null)
    }
  })

  it('uploads a retouch once, asks for no further frame, and reports it shown only after a draw holds it', async () => {
    let count = 0
    const shown = vi.fn()
    setCaptureEngine(rasterEngine({ count: () => count, subscribe: () => () => {}, shown, follow: () => () => {} }))
    const runtime = createSurfaceSourceRuntime({ ...options, content: document.createElement('div') })
    try {
      await drain()
      rest(runtime)
      await drain()
      rest(runtime)
      const texture = runtime.texture()
      if (!texture) throw new Error('the runtime has no texture')
      texture.onUpdate?.(texture)
      const version = texture.version
      const view = document.createElement('canvas')

      count += 1
      expect(runtime.frame()).toBe(false)
      expect(texture.version).toBe(version + 1)
      runtime.shownOn(view)
      expect(shown).not.toHaveBeenCalled()
      texture.onUpdate?.(texture)
      runtime.shownOn(view)
      expect(shown).toHaveBeenCalledWith(view)
      runtime.frame()
      expect(texture.version).toBe(version + 1)
    } finally {
      runtime.dispose()
      setCaptureEngine(null)
    }
  })
})

describe('storage changes after an upload has been armed', () => {
  it.each(['tier', 'raster', 'size', 'resolution', 'display'] as const)(
    'invalidates %s storage in the same frame without replacing the texture',
    (change) => {
      const runtime = createSurfaceSourceRuntime({content:document.createElement('div'),size:[200,100],resolution:'auto',pixelRatio:1,onError:error=>{throw error}})
      completePaint(runtime.source.canvas)
      runtime.frame()
      const texture = runtime.texture()!
      const disposed = vi.fn()
      texture.addEventListener('dispose', disposed)
      const version = texture.version
      if (change === 'tier') runtime.proposeTier(1, 2)
      if (change === 'raster') runtime.proposeRaster(1, [2, 3])
      if (change === 'size') runtime.setSize([500, 300])
      // Same dimensions, different mip allocation.
      if (change === 'resolution') runtime.setResolution(1)
      if (change === 'display') runtime.setPixelRatio(2)
      expect(disposed).toHaveBeenCalledTimes(1)
      expect(runtime.texture()).toBe(texture)
      expect(texture.version).toBeGreaterThan(version)
      texture.onUpdate?.(texture)
      expect(runtime.uploadedGeneration()).toBe(runtime.currentPaint()?.frame.generation)
      runtime.frame()
      expect(disposed).toHaveBeenCalledTimes(1)
      runtime.dispose()
    },
  )
})

it('keeps the previous paint and its storage through a pad change until a paint captured at the new pad lands', () => {
  const content = document.createElement('div')
  const runtime = createSurfaceSourceRuntime({ content, size: [200, 100], resolution: 1, pixelRatio: 1, onError: (error) => { throw error }, drawsPad: () => true })
  completePaint(runtime.source.canvas)
  runtime.frame()
  const texture = runtime.texture()
  if (!texture) throw new Error('The runtime made no texture')
  const disposed = vi.fn()
  texture.addEventListener('dispose', disposed)
  const version = texture.version
  content.style.outline = '8px solid red'
  runtime.refreshPad()
  expect([runtime.source.canvas.width, runtime.source.canvas.height]).toEqual([218, 118])
  for (let i = 0; i < 3; i++) runtime.frame()
  expect(disposed).not.toHaveBeenCalled()
  expect(texture.version).toBe(version)
  expect([texture.repeat.x, texture.repeat.y]).toEqual([1, 1])
  completePaint(runtime.source.canvas)
  for (let i = 0; i < 5; i++) runtime.frame()
  expect(disposed).toHaveBeenCalledTimes(1)
  expect(texture.version).toBeGreaterThan(version)
  expect([texture.repeat.x, texture.repeat.y]).toEqual([200 / 218, 100 / 118])
  expect(texture.offset.x).toBeCloseTo(9 / 218)
  expect(texture.offset.y).toBeCloseTo(9 / 118)
  runtime.dispose()
})

it("pads the store for the root's outer chrome before the engine's first capture, only while a presenter draws the pad", () => {
  const content = document.createElement('div')
  content.style.outline = '3px solid red'
  let drawn = true
  const runtime = createSurfaceSourceRuntime({ content, size: [200, 100], resolution: 1, pixelRatio: 1, onError: (error) => { throw error }, drawsPad: () => drawn })
  const store = () => [runtime.source.canvas.width, runtime.source.canvas.height]
  expect(store()).toEqual([208, 108])
  drawn = false
  runtime.refreshPad()
  expect(store()).toEqual([200, 100])
  runtime.dispose()
  const unasked = createSurfaceSourceRuntime({ content: document.createElement('div'), size: [200, 100], resolution: 1, pixelRatio: 1, onError: (error) => { throw error } })
  unasked.element.style.outline = '3px solid red'
  unasked.refreshPad()
  expect([unasked.source.canvas.width, unasked.source.canvas.height]).toEqual([200, 100])
  unasked.dispose()
})

it('uploads the paint captured at a new pad before a later chrome change re-cuts the store', () => {
  const content = document.createElement('div')
  const runtime = createSurfaceSourceRuntime({ content, size: [200, 100], resolution: 1, pixelRatio: 1, onError: (error) => { throw error }, drawsPad: () => true })
  completePaint(runtime.source.canvas)
  runtime.frame()
  const texture = runtime.texture()
  if (!texture) throw new Error('The runtime made no texture')
  content.style.outline = '8px solid red'
  runtime.refreshPad()
  content.style.outline = '16px solid red'
  completePaint(runtime.source.canvas)
  for (let i = 0; i < 5 && texture.repeat.x === 1; i++) runtime.frame()
  expect([texture.repeat.x, texture.repeat.y]).toEqual([200 / 218, 100 / 118])
  expect([runtime.source.canvas.width, runtime.source.canvas.height]).toEqual([218, 118])
  const version = texture.version
  texture.onUpdate?.(texture)
  runtime.frame()
  expect([runtime.source.canvas.width, runtime.source.canvas.height]).toEqual([234, 134])
  for (let i = 0; i < 3; i++) runtime.frame()
  expect(texture.version).toBe(version)
  expect([texture.repeat.x, texture.repeat.y]).toEqual([200 / 218, 100 / 118])
  runtime.dispose()
})

it('uploads the paints of a shrinking chrome at the larger pad, and moves the store once a paint read after the shrink has uploaded', () => {
  const content = document.createElement('div')
  const runtime = createSurfaceSourceRuntime({ content, size: [200, 100], resolution: 1, pixelRatio: 1, onError: (error) => { throw error }, drawsPad: () => true })
  completePaint(runtime.source.canvas)
  runtime.frame()
  const texture = runtime.texture()
  if (!texture) throw new Error('The runtime made no texture')
  const store = () => [runtime.source.canvas.width, runtime.source.canvas.height]
  content.style.outline = '8px solid red'
  runtime.repaint({ immediate: true })
  completePaint(runtime.source.canvas)
  runtime.frame()
  expect(store()).toEqual([218, 118])
  completePaint(runtime.source.canvas)
  for (let i = 0; i < 5 && texture.repeat.x === 1; i++) runtime.frame()
  for (let i = 0; i < 3; i++) runtime.frame()
  texture.onUpdate?.(texture)

  content.style.outline = ''
  runtime.repaint({ immediate: true })
  completePaint(runtime.source.canvas)
  const version = texture.version
  runtime.frame()
  expect(texture.version).toBeGreaterThan(version)
  expect(store()).toEqual([218, 118])
  expect([texture.repeat.x, texture.repeat.y]).toEqual([200 / 218, 100 / 118])
  texture.onUpdate?.(texture)
  expect(runtime.source.drawTrailsPaint).toBe(true)
  const committed = texture.version
  runtime.frame()
  expect(texture.version).toBeGreaterThan(committed)
  expect(store()).toEqual([218, 118])
  texture.onUpdate?.(texture)
  runtime.frame()
  expect(store()).toEqual([218, 118])

  completePaint(runtime.source.canvas)
  runtime.frame()
  texture.onUpdate?.(texture)
  runtime.frame()
  expect(store()).toEqual([218, 118])
  texture.onUpdate?.(texture)
  runtime.frame()
  expect(store()).toEqual([200, 100])
  runtime.dispose()
})
