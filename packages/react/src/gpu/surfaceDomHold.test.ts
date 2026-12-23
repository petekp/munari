// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeCrossingTestCapture } from './surfaceCrossingTestEngine'
import { reparentLiveDom, syncLiftingSnapshot } from './surfaceDomHold'
import { createSurfaceHoldState } from './surfaceResources'

const animationsOf = new WeakMap<Element, FakeAnimation[]>()
const timeline = { currentTime: 1000 }
let restoreAnimations: (() => void) | null = null

class FakeAnimation {
  playState: AnimationPlayState = 'running'
  currentTime: number | null = 300
  readonly animationName = 'slide'
  readonly timeline = timeline
  readonly playbackRate = 1
  readonly pending = false
  readonly effect = { getComputedTiming: () => ({ endTime: Infinity }) }
  constructor(public startTime: number | null) {}
  pause() { this.playState = 'paused' }
  play() { this.playState = 'running' }
}

beforeEach(() => {
  const animations = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations')
  const documentTimeline = Object.getOwnPropertyDescriptor(document, 'timeline')
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value(this: Element, options?: { subtree?: boolean }) {
      const elements = options?.subtree ? [this, ...this.querySelectorAll('*')] : [this]
      return elements.flatMap(element => animationsOf.get(element) ?? [])
    },
  })
  Object.defineProperty(document, 'timeline', { configurable: true, value: timeline })
  restoreAnimations = () => {
    if (animations) Object.defineProperty(Element.prototype, 'getAnimations', animations)
    else Reflect.deleteProperty(Element.prototype, 'getAnimations')
    if (documentTimeline) Object.defineProperty(document, 'timeline', documentTimeline)
    else Reflect.deleteProperty(document, 'timeline')
  }
})

afterEach(() => {
  restoreAnimations?.()
  restoreAnimations = null
  document.body.replaceChildren()
})

function crossing(live: boolean) {
  const pageNode = document.createElement('div')
  const captureRoot = document.createElement('div')
  const liveNode = document.createElement('div')
  const bar = document.createElement('span')
  liveNode.append(bar)
  pageNode.append(liveNode)
  document.body.append(pageNode, captureRoot)
  const slide = new FakeAnimation(100)
  animationsOf.set(bar, [slide])
  const state = createSurfaceHoldState()
  const step = (draws: { page: boolean; gl: boolean }, pageHeld: boolean, shownReadAt: number | null = null) =>
    reparentLiveDom(liveNode, pageNode, captureRoot, true, draws, pageHeld, state, null, { live, shownReadAt })
  return {
    slide,
    liveNode,
    pageNode,
    captureRoot,
    lift: () => step({ page: true, gl: true }, true),
    present: () => step({ page: true, gl: true }, false),
    land: (shownReadAt: number | null) => step({ page: true, gl: false }, true, shownReadAt),
  }
}

describe('the /gpu motion hold', () => {
  it('pauses the page content on the lifting edge and resumes it when the lift is abandoned', () => {
    const { slide, liveNode, pageNode, lift, land } = crossing(false)
    lift()
    expect(liveNode.parentElement).toBe(pageNode)
    expect(slide.playState).toBe('paused')
    land(null)
    expect(slide.playState).toBe('running')
    expect(slide.startTime).toBe(100)
  })

  it('keeps content that is not live paused until the page has it again', () => {
    const { slide, liveNode, captureRoot, pageNode, lift, present, land } = crossing(false)
    lift()
    present()
    expect(liveNode.parentElement).toBe(captureRoot)
    expect(slide.playState).toBe('paused')
    land(700)
    expect(liveNode.parentElement).toBe(pageNode)
    expect(slide.playState).toBe('running')
    expect(slide.startTime).toBe(100)
  })

  it('runs live content from the first scene frame, and lands it running from the pose of the last drawn capture', () => {
    const { slide, liveNode, captureRoot, pageNode, lift, present, land } = crossing(true)
    lift()
    expect(slide.playState).toBe('paused')
    present()
    expect(liveNode.parentElement).toBe(captureRoot)
    expect(slide.playState).toBe('running')
    land(800)
    expect(liveNode.parentElement).toBe(pageNode)
    expect(slide.playState).toBe('running')
    expect(slide.currentTime).toBe(100)
  })
})

describe('the /gpu lifting copy selection', () => {
  function liftSelected(drawsBrowserPaint: boolean) {
    const highlights = new Map<string, Set<Range>>()
    Object.defineProperty(window, 'CSS', { configurable: true, value: { highlights } })
    Object.defineProperty(window, 'Highlight', { configurable: true, value: class extends Set<Range> {} })
    Object.defineProperty(document, 'adoptedStyleSheets', { configurable: true, writable: true, value: [] })
    const pageNode = document.createElement('div')
    const captureRoot = document.createElement('div')
    const liveNode = document.createElement('p')
    liveNode.textContent = 'Selected words'
    pageNode.append(liveNode)
    document.body.append(pageNode, captureRoot)
    document.getSelection()?.selectAllChildren(liveNode)
    const { capture, engine } = makeCrossingTestCapture(() => {})
    capture.drawsBrowserPaint = drawsBrowserPaint
    const source = engine.createSource(document.createElement('div'), 100, 40)
    reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, true, createSurfaceHoldState(), source, { live: false, shownReadAt: null })
    const drawn = [...highlights.values()].flatMap(highlight => [...highlight])
    return { drawn, copy: captureRoot.firstElementChild }
  }

  it('draws the selection on a copy whose source shows the browser paint', () => {
    const { drawn, copy } = liftSelected(true)
    expect(copy?.textContent).toBe('Selected words')
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.every(range => copy?.contains(range.startContainer))).toBe(true)
  })

  it('leaves the selection on a copy to a rasterizing engine that redraws it', () => {
    const { drawn, copy } = liftSelected(false)
    expect(copy?.textContent).toBe('Selected words')
    expect(drawn).toEqual([])
  })
})

describe('the /gpu lifting copy while the rules that style it load', () => {
  it('keeps the copy in use until they have loaded, then takes the new content', () => {
    const pageNode = document.createElement('div')
    const captureRoot = document.createElement('div')
    const liveNode = document.createElement('p')
    liveNode.textContent = 'Styled by class'
    pageNode.append(liveNode)
    document.body.append(pageNode, captureRoot)
    const state = createSurfaceHoldState()
    let loading = false
    state.names = { update: () => loading, release() {} }
    reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, true, state, null, { live: false, shownReadAt: null })

    loading = true
    liveNode.textContent = 'Styled by id'
    syncLiftingSnapshot(liveNode, captureRoot, state, null)
    expect(captureRoot.textContent).toBe('Styled by class')

    loading = false
    syncLiftingSnapshot(liveNode, captureRoot, state, null)
    expect(captureRoot.textContent).toBe('Styled by id')
  })
})
