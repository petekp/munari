// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HELD_HIT_ATTRIBUTE } from '@munari/core'
import { createDirectMediaSource } from './directMediaSource'
import { createSurfaceHoldState } from './surfaceResources'
import { syncSurfaceDomHold } from './surfaceDomHold'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function stubCanvas2d(opts: { tainted?: boolean } = {}) {
  const draws: Array<readonly (CanvasImageSource | number)[]> = []
  const qualities: string[] = []
  const proto = HTMLCanvasElement.prototype
  const makeContext = () => ({
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    roundRect() {},
    clip() {},
    fillRect() {},
    fill() {},
    fillStyle: '',
    imageSmoothingEnabled: true,
    set imageSmoothingQuality(value: string) {
      qualities.push(value)
    },
    drawImage(...args: readonly (CanvasImageSource | number)[]) {
      draws.push(args)
    },
    getImageData() {
      if (opts.tainted) throw new DOMException('Tainted canvases may not be exported.', 'SecurityError')
      return { data: new Uint8ClampedArray(4) }
    },
  })
  const ctx = makeContext()
  // SAFETY: `happy-dom` has no `CanvasRenderingContext2D`; this double implements every member `directMediaSource` invokes.
  vi.spyOn(proto, 'getContext').mockImplementation(() => ctx as never)
  return Object.assign(draws, { qualities })
}

function makeReadyImg(nw = 200, nh = 100): HTMLImageElement {
  const img = document.createElement('img')
  Object.defineProperty(img, 'complete', { value: true })
  Object.defineProperty(img, 'naturalWidth', { value: nw })
  Object.defineProperty(img, 'naturalHeight', { value: nh })
  return img
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('createDirectMediaSource', () => {
  it('paints a ready image immediately and updates paintCount on repaint', () => {
    const draws = stubCanvas2d()
    const root = document.createElement('div')
    const img = makeReadyImg()
    root.append(img)
    document.body.append(root)

    const source = createDirectMediaSource(img, root, 'img', 100, 100, { scale: 2 })
    expect(source.refusal()).toBeNull()
    expect(source.painted()).toBe(true)
    expect(source.paintCount()).toBe(1)
    expect(source.boxStore()).toEqual([200, 200])
    expect(source.drawTrailsPaint).toBe(false)
    expect(source.drawsBrowserPaint).toBe(false)
    expect(source.host).not.toBe(source.canvas)
    expect(source.element).not.toBe(img)
    expect(draws.length).toBeGreaterThanOrEqual(2) // 1x1 probe + real draw
    expect(draws.qualities.at(-1)).toBe('low') // 200x100 -> 200x200 device px (upscale)

    source.setSize(50, 50)
    expect(source.paintCount()).toBe(2)
    expect(draws.qualities.at(-1)).toBe('high') // 200x100 -> 100x100 device px (downscale)

    source.setSize(120, 80)
    expect(source.paintCount()).toBe(3)
    expect(source.boxStore()).toEqual([240, 160])
    source.dispose()
  })

  it('draws a non-filling image at its own measured box instead of stretching to the root', () => {
    const draws = stubCanvas2d()
    const root = document.createElement('div')
    const img = makeReadyImg(100, 80)
    root.append(img)
    document.body.append(root)

    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 200))
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(30, 35, 100, 80))

    const source = createDirectMediaSource(img, root, 'img', 300, 200, { scale: 1 })
    const lastDraw = draws.at(-1)
    expect(lastDraw).toEqual([img, 20, 15, 100, 80])
    source.dispose()
  })

  it('redraws on style-only mutations and notifies onContentChange for DOM/ancestor changes', async () => {
    stubCanvas2d()
    const ancestor = document.createElement('div')
    const root = document.createElement('div')
    const img = makeReadyImg(200, 100)
    root.append(img)
    ancestor.append(root)
    document.body.append(ancestor)

    const onContentChange = vi.fn()
    const source = createDirectMediaSource(img, root, 'img', 100, 100, { onContentChange })
    expect(source.paintCount()).toBe(1)

    img.style.objectFit = 'contain'
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(source.paintCount()).toBe(2)

    ancestor.className = 'changed'
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(2)
    // Style key unchanged when ancestor class alters no computed style in happy-dom.
    expect(source.paintCount()).toBe(2)

    img.style.borderRadius = '16px'
    await flushMicrotasks()
    expect(source.paintCount()).toBe(3)
    source.dispose()
  })

  it('refuses a cross-origin tainted image with unsupported-content without throwing', () => {
    stubCanvas2d({ tainted: true })
    const root = document.createElement('div')
    const img = makeReadyImg(64, 64)
    root.append(img)
    document.body.append(root)

    const onStatusChange = vi.fn()
    const source = createDirectMediaSource(img, root, 'img', 64, 64, { onStatusChange })
    expect(source.refusal()).toBe('unsupported-content')
    expect(source.painted()).toBe(false)
    expect(onStatusChange).toHaveBeenCalled()
    source.dispose()
  })

  it('refuses a broken image on error event and never hangs', () => {
    stubCanvas2d()
    const root = document.createElement('div')
    const img = document.createElement('img')
    Object.defineProperty(img, 'complete', { value: false })
    Object.defineProperty(img, 'naturalWidth', { value: 0 })
    Object.defineProperty(img, 'naturalHeight', { value: 0 })
    root.append(img)
    document.body.append(root)

    const onStatusChange = vi.fn()
    const source = createDirectMediaSource(img, root, 'img', 64, 64, { onStatusChange })
    expect(source.refusal()).toBeNull()
    expect(source.painted()).toBe(false)

    img.dispatchEvent(new Event('error'))
    expect(source.refusal()).toBe('unsupported-content')
    expect(onStatusChange).toHaveBeenCalled()
    source.dispose()
  })

  it('refuses a tainted video with video-cross-origin', () => {
    stubCanvas2d({ tainted: true })
    const root = document.createElement('div')
    const video = document.createElement('video')
    Object.defineProperty(video, 'readyState', { value: 4 })
    Object.defineProperty(video, 'videoWidth', { value: 160 })
    Object.defineProperty(video, 'videoHeight', { value: 90 })
    root.append(video)
    document.body.append(root)

    const source = createDirectMediaSource(video, root, 'video', 160, 90)
    expect(source.refusal()).toBe('video-cross-origin')
    source.dispose()
  })

  it('starts and cancels requestVideoFrameCallback with scene presence and pause', () => {
    stubCanvas2d()
    const root = document.createElement('div')
    const video = document.createElement('video')
    Object.defineProperty(video, 'readyState', { value: 4 })
    Object.defineProperty(video, 'videoWidth', { value: 160 })
    Object.defineProperty(video, 'videoHeight', { value: 90 })
    let paused = false
    Object.defineProperty(video, 'paused', { get: () => paused })
    Object.defineProperty(video, 'ended', { value: false })
    const cancelSpy = vi.fn()
    const reqSpy = vi.fn(() => 42)
    Object.defineProperty(video, 'requestVideoFrameCallback', { value: reqSpy })
    Object.defineProperty(video, 'cancelVideoFrameCallback', { value: cancelSpy })
    root.append(video)
    document.body.append(root)

    const source = createDirectMediaSource(video, root, 'video', 160, 90)
    expect(reqSpy).not.toHaveBeenCalled()

    source.setInScene(true)
    expect(reqSpy).toHaveBeenCalledTimes(1)

    paused = true
    video.dispatchEvent(new Event('pause'))
    expect(cancelSpy).toHaveBeenCalledWith(42)

    paused = false
    video.dispatchEvent(new Event('play'))
    expect(reqSpy).toHaveBeenCalledTimes(2)

    source.setInScene(false)
    expect(cancelSpy).toHaveBeenCalledTimes(2)
    source.dispose()
  })

  it('parks captureRoot for img and detaches it cleanly on dispose', () => {
    stubCanvas2d()
    const root = document.createElement('div')
    const captureRoot = document.createElement('div')
    const img = makeReadyImg(120, 80)
    root.append(img)
    document.body.append(root)

    const source = createDirectMediaSource(img, root, 'img', 120, 80, { captureRoot })
    expect(source.element).toBe(captureRoot)
    expect(source.host.contains(captureRoot)).toBe(true)
    expect(source.host.style.opacity).toBe('0')
    expect(source.host.style.left).toBe('-100000px')
    expect(source.host.style.width).toBe('120px')
    expect(source.host.style.height).toBe('80px')

    source.setSize(200, 100)
    expect(source.host.style.width).toBe('200px')
    expect(source.host.style.height).toBe('100px')

    source.dispose()
    expect(source.host.isConnected).toBe(false)
    expect(captureRoot.parentElement).toBeNull()
  })

  it('reacts to data-theme and custom-property changes, skips transform and Munari attrs', async () => {
    stubCanvas2d()
    const ancestor = document.createElement('div')
    const root = document.createElement('div')
    const img = makeReadyImg(200, 100)
    root.append(img)
    ancestor.append(root)
    document.body.append(ancestor)

    const onContentChange = vi.fn()
    const source = createDirectMediaSource(img, root, 'img', 100, 100, { onContentChange })

    // Non-inherited ancestor transform is fast-pathed.
    ancestor.style.transform = 'translateX(12px)'
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(0)

    // Munari hold/hit attributes are ignored.
    ancestor.setAttribute('data-munari-held', '')
    root.setAttribute(HELD_HIT_ATTRIBUTE, '')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(0)

    // Ancestor custom property triggers a leading check on a quiet page,
    // throttles rapid follow-up style writes with a trailing check, and lets
    // discrete attributes (like `data-theme`) bypass and cancel the style timer.
    ancestor.style.setProperty('--accent', 'red')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(1)

    ancestor.style.setProperty('--accent', 'blue')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(1)

    ancestor.setAttribute('data-theme', 'dark')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(2)

    await new Promise((resolve) => setTimeout(resolve, 280))
    expect(onContentChange).toHaveBeenCalledTimes(2)

    ancestor.style.setProperty('--accent', 'green')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(3)

    ancestor.style.setProperty('--accent', 'yellow')
    await flushMicrotasks()
    expect(onContentChange).toHaveBeenCalledTimes(3)

    await new Promise((resolve) => setTimeout(resolve, 280))
    expect(onContentChange).toHaveBeenCalledTimes(4)

    source.dispose()
  })

  it('keeps held video style and attributes intact across repeated syncSurfaceDomHold calls', () => {
    stubCanvas2d()
    const slot = document.createElement('div')
    const live = document.createElement('div')
    const video = document.createElement('video')
    Object.defineProperty(video, 'readyState', { value: 4 })
    Object.defineProperty(video, 'videoWidth', { value: 160 })
    Object.defineProperty(video, 'videoHeight', { value: 90 })
    live.append(video)
    slot.append(live)
    document.body.append(slot)

    const source = createDirectMediaSource(video, live, 'video', 160, 90)
    const state = createSurfaceHoldState()
    state.directMedia = source
    const setAttrSpy = vi.spyOn(slot, 'setAttribute')
    const remAttrSpy = vi.spyOn(slot, 'removeAttribute')
    const params = {
      // SAFETY: `syncScenePlacement` is disabled when `source` is null.
      host: {} as never,
      phase: 'gl' as const,
      pageHeld: false,
      resting: false,
      exclusive: true,
      explicitSize: [160, 90] as const,
      contentSize: [160, 90] as const,
      pageNode: slot,
      holdNode: slot,
      standIn: null,
      placeNode: slot,
      liveNode: live,
      captureRoot: document.createElement('div'),
      state,
      source: null,
      motion: { live: false, shownReadAt: null },
      stopMotion: null,
      rescale: () => {},
    }
    syncSurfaceDomHold(params)
    expect(slot.style.opacity).toBe('0.0001')
    expect(slot.hasAttribute('data-munari-held')).toBe(true)
    expect(live.hasAttribute(HELD_HIT_ATTRIBUTE)).toBe(true)
    setAttrSpy.mockClear()
    remAttrSpy.mockClear()

    syncSurfaceDomHold(params)
    expect(setAttrSpy).toHaveBeenCalledTimes(0)
    expect(remAttrSpy).toHaveBeenCalledTimes(0)
    source.dispose()
  })
})
