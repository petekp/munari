// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"enableIframePageLoading":true}}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SVG = 'data:image/svg+xml,'
const LARGE = SVG + 'x'.repeat(9_000_000)

interface Pending {
  readonly image: HTMLImageElement
  readonly url: string
  readonly finish: () => void
  readonly fail: () => void
}

let pending: Pending[] = []
let shadow: ShadowRoot | null = null
let idle: (() => void)[] = []
const runIdle = () => idle.splice(0).forEach((run) => run())

const frames = () => [...(shadow?.querySelectorAll('iframe') ?? [])]
const loading = (index: number) => {
  const load = pending[index]
  if (!load) throw new Error(`no picture ${index} is loading`)
  return load
}
const settled = async (picture: Promise<HTMLImageElement>) => {
  loading(pending.length - 1).finish()
  return picture
}

async function freshModule() {
  vi.resetModules()
  const { loadSvgPicture, withPictureFrame } = await import('./snapdomPictureFrame')
  return { loadSvgPicture, hold: () => withPictureFrame({ dispose() {} }).dispose }
}

beforeEach(() => {
  pending = []
  shadow = null
  idle = []
  vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run))
  const attachShadow = HTMLElement.prototype.attachShadow
  vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(function (this: HTMLElement, init) {
    shadow = attachShadow.call(this, init)
    return shadow
  })
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(function (this: HTMLImageElement) {
    return new Promise<void>((resolve, reject) => {
      pending.push({ image: this, url: this.src, finish: resolve, fail: () => reject(new Error('broken')) })
    })
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.documentElement.querySelectorAll(':scope > div').forEach((host) => host.remove())
})

describe('loadSvgPicture', () => {
  it('loads an image of the page outside the page document', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    const picture = await settled(loadSvgPicture(SVG))
    expect(picture).toBeInstanceOf(HTMLImageElement)
    expect(picture.ownerDocument).toBe(frames()[0]?.contentDocument)
    release()
  })

  it('keeps one frame between pictures until the last holder leaves', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const releases = [hold(), hold()]
    await settled(loadSvgPicture(SVG))
    const [frame] = frames()
    await settled(loadSvgPicture(SVG))
    releases[0]?.()
    releases[0]?.()
    expect(frames()).toEqual([frame])
    releases[1]?.()
    expect(frames()).toEqual([])
    expect(shadow?.host.isConnected).toBe(false)
  })

  it('replaces a full frame once the pictures in it have loaded', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    const first = loadSvgPicture(LARGE)
    const [full] = frames()
    await settled(loadSvgPicture(LARGE))
    expect(frames()).toEqual([full])
    runIdle()
    expect(frames()).toHaveLength(2)
    const next = await settled(loadSvgPicture(SVG))
    expect(next.ownerDocument).toBe(frames()[1]?.contentDocument)
    expect(frames()).toContain(full)
    loading(0).finish()
    await first
    expect(frames()).toHaveLength(1)
    expect(frames()).not.toContain(full)
    release()
  })

  it('replaces a full frame in a hidden page of a browser with no idle callback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    vi.stubGlobal('requestAnimationFrame', () => 0)
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    await settled(loadSvgPicture(LARGE))
    await settled(loadSvgPicture(LARGE))
    const [full] = frames()
    vi.advanceTimersByTime(1000)
    expect(frames()).toHaveLength(1)
    expect(frames()).not.toContain(full)
    release()
  })

  it('makes no new frame when the last holder left before the page was idle', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    await settled(loadSvgPicture(LARGE))
    await settled(loadSvgPicture(LARGE))
    release()
    runIdle()
    expect(frames()).toEqual([])
    expect(shadow?.host.isConnected).toBe(false)
  })

  it('lets a picture finish after the last holder has left', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    const picture = loadSvgPicture(SVG)
    release()
    expect(frames()).toHaveLength(1)
    await settled(picture)
    expect(frames()).toEqual([])
  })

  it('tries a picture that failed once more in the page and then gives its error', async () => {
    const { loadSvgPicture } = await freshModule()
    const picture = loadSvgPicture(SVG)
    loading(0).fail()
    await vi.waitFor(() => loading(1))
    expect(frames()).toEqual([])
    expect(loading(1).image.ownerDocument).toBe(document)
    loading(1).fail()
    await expect(picture).rejects.toThrow('broken')
  })

  it('loads in the page when its frame is taken off the page', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    const release = hold()
    const picture = loadSvgPicture(SVG)
    const view = frames()[0]?.contentWindow
    view?.dispatchEvent(new Event('pagehide'))
    shadow?.host.remove()
    await vi.waitFor(() => loading(1))
    loading(1).finish()
    expect((await picture).ownerDocument).toBe(document)

    const next = await settled(loadSvgPicture(SVG))
    expect(frames()).toHaveLength(1)
    expect(next.ownerDocument).toBe(frames()[0]?.contentDocument)
    release()
  })

  it('loads in the page where script may not read a frame', async () => {
    const { hold, loadSvgPicture } = await freshModule()
    vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(null)
    const release = hold()
    const picture = await settled(loadSvgPicture(SVG))
    expect(picture.ownerDocument).toBe(document)
    expect(shadow?.host.isConnected).toBe(false)
    release()
  })
})
