// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { reparentLiveDom } from './surfaceDomHold'
import { createSurfaceHoldState } from './surfaceResources'

const animationsOf = new WeakMap<Element, FakeAnimation[]>()
const timeline = { currentTime: 1000 }
const landingFrame = 1000
let restoreAnimations: (() => void) | null = null

class FakeAnimation {
  playState: AnimationPlayState = 'running'
  currentTime: number | null = 300
  playbackRate = 1
  readonly animationName = 'slide'
  readonly timeline = timeline
  #startTime: number | null
  constructor(startTime: number | null) { this.#startTime = startTime }
  get startTime() { return this.#startTime }
  set startTime(time: number | null) {
    this.#startTime = time
    if (time !== null) this.playState = 'running'
  }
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
  timeline.currentTime = landingFrame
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

  it('runs live content from the first scene frame, lands it still at the pose of the last drawn capture, and runs it on from that pose as of the landing frame', async () => {
    const { slide, liveNode, captureRoot, pageNode, lift, present, land } = crossing(true)
    lift()
    expect(slide.playState).toBe('paused')
    present()
    expect(liveNode.parentElement).toBe(captureRoot)
    expect(slide.playState).toBe('running')
    land(800)
    expect(liveNode.parentElement).toBe(pageNode)
    expect(slide.playState).toBe('paused')
    expect(slide.currentTime).toBe(100)
    timeline.currentTime = landingFrame + 17
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(slide.playState).toBe('running')
    expect(slide.startTime).toBe(landingFrame - 100)
  })
})
