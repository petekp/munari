// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameTail, drawSurfaceFrame, syncScrollViewport } from './gpuEngine'
import { raycastSurfaces } from './gpuSurfaceHit'
import { asGpu, makeTestSurface, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, type SurfaceFrame } from './host'
import { DEFAULT_OVERSCAN_PX } from './overscan'
import type { CanvasScrollState } from './scrollWindow'
import { createPlaneGeometry } from './surfacePlane'

const WINDOW = { width: 1000, height: 800 }
const CARD_SIZE = 100
const CARD_Z = 300

let animationFrames: FrameRequestCallback[] = []
let frameTime = 0
let canvases = 0

beforeEach(() => {
  animationFrames = []
  vi.stubGlobal('innerWidth', WINDOW.width)
  vi.stubGlobal('innerHeight', WINDOW.height)
  vi.stubGlobal('devicePixelRatio', 1)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => animationFrames.push(callback))
  vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: frameTime }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function page(length: number, cardMiddle = 0) {
  const host = getOrCreateGpuHost(`canvas-camera-${++canvases}`)
  const { viewport } = host
  const { renderer } = stubRenderer()
  host.renderer = renderer
  const hostEl = document.createElement('div')
  const canvasEl = document.createElement('canvas')
  const scroll: CanvasScrollState = { appliedWindow: null, missed: false, shows: { place: false, camera: true, partial: false } }
  let scrolled = 0
  hostEl.getBoundingClientRect = () => new DOMRect(0, -scrolled, WINDOW.width, length)
  canvasEl.getBoundingClientRect = () => new DOMRect(viewport.left, viewport.top, viewport.width, viewport.height)
  host.canvas = canvasEl
  const sync = (applyStyle: boolean) =>
    syncScrollViewport({ hostEl, canvasEl, host, renderer: null, overscan: DEFAULT_OVERSCAN_PX, fov: 42, scroll, applyStyle })
  const root = document.createElement('div')
  const geometry = createPlaneGeometry(renderer.device, CARD_SIZE, CARD_SIZE, 1)
  let y = 0
  const at = (up: number, z: number) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, up, z, 1])
  host.registerSurface(makeTestSurface({
    id: 'card',
    element: () => root,
    geometry: () => geometry,
    worldMat: () => at(y, CARD_Z),
    invWorldMat: () => at(-y, -CARD_Z),
    tick(frame: SurfaceFrame) {
      frame.surfaceDrawOrder.add('card')
      y = viewport.top + viewport.height / 2 - (cardMiddle - scrolled)
      return null
    },
  }))
  return {
    viewport,
    scroll,
    beginFrame: () => sync(true),
    scrollTo(place: number) {
      scrolled = place
      sync(false)
    },
    draw: () => drawSurfaceFrame(host, renderer, 16, 16, createFrameTail(), sync(true), () => {}),
    paint() {
      frameTime += 16
      for (const callback of animationFrames.splice(0)) callback(frameTime)
    },
    cardTop() {
      for (let clientY = 0; clientY < WINDOW.height; clientY++) {
        if (raycastSurfaces(host, WINDOW.width / 2, clientY)) return clientY
      }
      return null
    },
    farReflection: () => viewport.top + viewport.height / 2 - viewport.cameraY + scrolled,
  }
}

function cardTopFromWindowMiddle(cameraZ: number, cardMiddle: number, scrolled: number): number {
  const windowMiddle = WINDOW.height / 2
  const magnification = cameraZ / (cameraZ - CARD_Z)
  return windowMiddle + (cardMiddle - CARD_SIZE / 2 - scrolled - windowMiddle) * magnification
}

describe('the camera of a canvas on a long page', () => {
  it('moves a reflection over the page as far as the page scrolls, also when the canvas moves', () => {
    const { draw, scrollTo, farReflection, viewport } = page(5000)
    const steps: number[] = []
    const canvasPlaces = new Set<number>()
    draw()
    let before = farReflection()
    for (let place = 10; place <= 4200; place += 10) {
      scrollTo(place)
      draw()
      steps.push(farReflection() - before)
      before = farReflection()
      canvasPlaces.add(viewport.top + place)
    }
    expect(canvasPlaces.size).toBeGreaterThan(10)
    for (const step of steps) expect(step).toBeCloseTo(10, 6)
  })

  it.each([['top', 0], ['middle', 2100], ['end', 4200]])('lets a pointer hit a raised card where it is seen, at the %s of the page', (_, scrolled) => {
    const cardMiddle = scrolled + 250
    const { draw, paint, scrollTo, cardTop, viewport } = page(5000, cardMiddle)
    scrollTo(scrolled)
    draw()
    paint()
    const seen = cardTopFromWindowMiddle(viewport.cameraZ, cardMiddle, scrolled)
    expect(Math.abs((cardTop() ?? Number.NaN) - seen)).toBeLessThanOrEqual(1)
  })

  it('lets a pointer hit the card on screen while the frame for a scroll is late', () => {
    const { draw, paint, scrollTo, cardTop, viewport } = page(5000, 2350)
    scrollTo(2100)
    draw()
    paint()
    const seen = cardTopFromWindowMiddle(viewport.cameraZ, 2350, 2100)
    scrollTo(2000)
    expect(Math.abs((cardTop() ?? Number.NaN) - (seen + 100))).toBeLessThanOrEqual(1)
    draw()
    expect(Math.abs((cardTop() ?? Number.NaN) - (seen + 100))).toBeLessThanOrEqual(1)
    paint()
    const caughtUp = cardTopFromWindowMiddle(viewport.cameraZ, 2350, 2000)
    expect(caughtUp - seen).toBeGreaterThan(110)
    expect(Math.abs((cardTop() ?? Number.NaN) - caughtUp)).toBeLessThanOrEqual(1)
  })

  it('stands over the middle of a canvas that fits in the window, wherever the page puts it', () => {
    const { draw, scrollTo, viewport } = page(700)
    for (const place of [0, 40, 300]) {
      scrollTo(place)
      draw()
      expect([viewport.cameraX, viewport.cameraY]).toEqual([0, 0])
    }
  })
})

describe('the band of a scrolled canvas', () => {
  const bandAfterScroll = (shows: Pick<CanvasScrollState['shows'], 'place' | 'camera'>, zoom = 1) => {
    vi.stubGlobal('visualViewport', { scale: zoom })
    const canvas = page(6000)
    canvas.scroll.shows = { ...shows, partial: false }
    for (const place of [2000, 2020]) {
      canvas.scrollTo(place)
      canvas.beginFrame()
    }
    return canvas.scroll.band
  }

  it('is drawn alone only when every frame of the scroll redraws the canvas', () => {
    expect(bandAfterScroll({ place: true, camera: false })).toEqual(expect.objectContaining({ left: 0, right: WINDOW.width }))
    expect(bandAfterScroll({ place: false, camera: true })).not.toBeNull()
    expect(bandAfterScroll({ place: false, camera: false })).toBeNull()
  })

  it('is the whole canvas on a pinch-zoomed page', () => {
    expect(bandAfterScroll({ place: true, camera: false }, 2)).toBeNull()
  })
})
