// @vitest-environment happy-dom
// matchMotion copies numeric timeline times while ignoring non-mutable ScrollTimeline
// percentage values that throw on assignment in Chromium.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { holdMotion, matchMotion, readMotionPoses, releaseMotion, rewindMotion, stopMotionAt } from '@munari/core'

interface ScrollProgressStub {
  readonly unit: string
  readonly value: number
}

describe('matchMotion scroll-driven timeline safety', () => {
  it('skips non-numeric CSSNumericValue currentTime without throwing', () => {
    const from = document.createElement('div')
    const to = document.createElement('div')

    const scrollProgress: ScrollProgressStub = { unit: 'percent', value: 50 }
    Object.defineProperty(from, 'getAnimations', {
      value: () => [
        {
          animationName: 'parallax',
          effect: { target: from },
          playState: 'running',
          currentTime: scrollProgress,
        },
        {
          animationName: 'pulse',
          effect: { target: from },
          playState: 'paused',
          currentTime: 420,
        },
      ],
    })

    let pulseTime: number | null = 0
    let pulsePaused = false
    Object.defineProperty(to, 'getAnimations', {
      value: () => [
        {
          animationName: 'parallax',
          playState: 'running',
          get currentTime(): ScrollProgressStub {
            return scrollProgress
          },
          set currentTime(_next: ScrollProgressStub) {
            throw new TypeError('ScrollTimeline currentTime is read-only')
          },
          pause() {},
        },
        {
          animationName: 'pulse',
          playState: 'running',
          get currentTime() {
            return pulseTime
          },
          set currentTime(next: number | null) {
            pulseTime = next
          },
          pause() {
            pulsePaused = true
          },
        },
      ],
    })

    expect(() => matchMotion(from, to)).not.toThrow()
    expect(pulseTime).toBe(420)
    expect(pulsePaused).toBe(true)
  })
})

interface FakeAnimationInit {
  readonly name?: string
  readonly playState: AnimationPlayState
  readonly currentTime: number | null
  readonly playbackRate?: number
  readonly pending?: boolean
  readonly endTime?: number
  readonly timeline?: { currentTime: number }
}

interface FakeEffect {
  target: Element | null
  getComputedTiming(): { endTime: number }
}

const pageTimeline = { currentTime: 1000 }

function fakeAnimation(init: FakeAnimationInit) {
  const calls: string[] = []
  let currentTime = init.currentTime
  const effect: FakeEffect = { target: null, getComputedTiming: () => ({ endTime: init.endTime ?? Infinity }) }
  const animation = {
    animationName: init.name ?? 'spin',
    playState: init.playState,
    get currentTime() {
      return currentTime
    },
    set currentTime(time: number | null) {
      if (animation.playState === 'idle' && time !== null) animation.playState = 'paused'
      currentTime = time
    },
    playbackRate: init.playbackRate ?? 1,
    pending: init.pending ?? false,
    startTime: null,
    timeline: init.timeline ?? pageTimeline,
    effect,
    calls,
    pause() {
      calls.push('pause')
      animation.playState = 'paused'
    },
    play() {
      calls.push('play')
      if (animation.playState === 'paused') animation.pending = true
      animation.playState = 'running'
    },
  }
  return animation
}

type FakeAnimation = ReturnType<typeof fakeAnimation>

function rootWith(...animations: FakeAnimation[]): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  for (const animation of animations) animation.effect.target = root
  Object.defineProperty(root, 'getAnimations', { value: () => animations })
  return root
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('holdMotion and releaseMotion', () => {
  it('stops only the running animations and returns exactly those', () => {
    const running = fakeAnimation({ playState: 'running', currentTime: 200 })
    const consumerPaused = fakeAnimation({ playState: 'paused', currentTime: 80 })
    const finished = fakeAnimation({ playState: 'finished', currentTime: 400 })
    const held = holdMotion(rootWith(running, consumerPaused, finished))
    expect(held).toEqual([running])
    expect(running.playState).toBe('paused')
    expect(consumerPaused.calls).toEqual([])
    expect(finished.calls).toEqual([])
  })

  it('resumes what it held and leaves an animation the consumer paused still paused', () => {
    const running = fakeAnimation({ playState: 'running', currentTime: 200 })
    const consumerPaused = fakeAnimation({ playState: 'paused', currentTime: 80 })
    releaseMotion(holdMotion(rootWith(running, consumerPaused)))
    expect(running.playState).toBe('running')
    expect(consumerPaused.playState).toBe('paused')
    expect(consumerPaused.calls).toEqual([])
  })

  it('does not restart an animation that finished or was cancelled during the hold', () => {
    const finishes = fakeAnimation({ playState: 'running', currentTime: 200 })
    const cancelled = fakeAnimation({ playState: 'running', currentTime: 300 })
    const held = holdMotion(rootWith(finishes, cancelled))
    finishes.playState = 'finished'
    cancelled.playState = 'idle'
    releaseMotion(held)
    expect(finishes.calls).toEqual(['pause'])
    expect(cancelled.calls).toEqual(['pause'])
  })

  it('resumes a copy matched during the hold together with its original', () => {
    const original = fakeAnimation({ name: 'pulse', playState: 'running', currentTime: 1917 })
    const copy = fakeAnimation({ name: 'pulse', playState: 'running', currentTime: 8 })
    const page = rootWith(original)
    const held = holdMotion(page)
    matchMotion(page, rootWith(copy))
    expect(copy.playState).toBe('paused')
    expect(copy.currentTime).toBe(1917)
    releaseMotion(held)
    expect(original.playState).toBe('running')
    expect(copy.playState).toBe('running')
  })

  it('runs a kept copy on at its original\'s pose when the hold that paused it is over', () => {
    const original = fakeAnimation({ name: 'pulse', playState: 'running', currentTime: 900 })
    const copy = fakeAnimation({ name: 'pulse', playState: 'paused', currentTime: 400 })
    matchMotion(rootWith(original), rootWith(copy))
    expect(copy.currentTime).toBe(900)
    expect(copy.playState).toBe('running')
  })
})

describe('rewindMotion', () => {
  const rewound = (init: FakeAnimationInit, at: number) => {
    const animation = fakeAnimation(init)
    Object.defineProperty(document, 'timeline', { value: pageTimeline, configurable: true })
    try {
      rewindMotion(rootWith(animation), at)
    } finally {
      Reflect.deleteProperty(document, 'timeline')
    }
    return animation
  }

  it('puts a running animation at the pose it had at the given timeline time, with its play pending from that pose', () => {
    const animation = rewound({ playState: 'running', currentTime: 500 }, 900)
    expect(animation.currentTime).toBe(400)
    expect(animation.playState).toBe('running')
    expect(animation.pending).toBe(true)
  })

  it('scales the rewind by the playback rate', () => {
    expect(rewound({ playState: 'running', currentTime: 500, playbackRate: 2 }, 900).currentTime).toBe(300)
    const reversed = rewound({ playState: 'running', currentTime: 500, playbackRate: -1, endTime: 1000 }, 900)
    expect(reversed.currentTime).toBe(600)
    expect(reversed.pending).toBe(true)
  })

  it('leaves paused animations and a time not yet reached alone', () => {
    const paused = rewound({ playState: 'paused', currentTime: 500 }, 900)
    expect(paused.currentTime).toBe(500)
    expect(paused.calls).toEqual([])
    const future = rewound({ playState: 'running', currentTime: 500 }, 1200)
    expect(future.currentTime).toBe(500)
    expect(future.calls).toEqual([])
  })

  it('leaves an animation on another timeline alone', () => {
    const animation = rewound({ playState: 'running', currentTime: 500, timeline: { currentTime: 1000 } }, 900)
    expect(animation.currentTime).toBe(500)
    expect(animation.calls).toEqual([])
  })

  it('holds a reversed animation whose effect never ends at a pose after zero, with its play pending from that pose', () => {
    const animation = rewound({ playState: 'running', currentTime: 500, playbackRate: -1 }, 900)
    expect(animation.currentTime).toBe(600)
    expect(animation.calls).toEqual(['pause', 'play'])
    expect(animation.pending).toBe(true)
  })

  it('runs an animation on from a pose before its start without pausing it', () => {
    const animation = rewound({ playState: 'running', currentTime: 50 }, 900)
    expect(animation.currentTime).toBe(-50)
    expect(animation.calls).toEqual([])
    expect(animation.playState).toBe('running')
  })
})

describe('readMotionPoses and stopMotionAt', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'timeline', { value: pageTimeline, configurable: true })
  })
  afterEach(() => {
    Reflect.deleteProperty(document, 'timeline')
  })

  it('reads the current time of each animation on the document timeline', () => {
    const running = fakeAnimation({ playState: 'running', currentTime: 500 })
    const paused = fakeAnimation({ playState: 'paused', currentTime: 80 })
    const scrolled = fakeAnimation({ playState: 'running', currentTime: 30, timeline: { currentTime: 10 } })
    const animations = rootWith(running, paused, scrolled).getAnimations()
    const poses = readMotionPoses(animations)
    expect(animations.map((animation) => poses.get(animation))).toEqual([500, 80, undefined])
  })

  it('stops each running animation at its read pose and moves it to another copy\'s pose, ahead or back', () => {
    const fast = fakeAnimation({ playState: 'running', currentTime: 500, playbackRate: 2 })
    const slow = fakeAnimation({ playState: 'running', currentTime: 300 })
    const root = rootWith(fast, slow)
    const first = readMotionPoses(root.getAnimations())
    fast.currentTime = 700
    slow.currentTime = 400
    const newer = readMotionPoses(root.getAnimations())
    fast.currentTime = 900
    slow.currentTime = 500
    const stopped = stopMotionAt(root, first)
    expect([fast.currentTime, slow.currentTime]).toEqual([500, 300])
    stopped.moveTo(newer)
    expect([fast.currentTime, slow.currentTime]).toEqual([700, 400])
    stopped.moveTo(first)
    expect([fast.currentTime, slow.currentTime]).toEqual([500, 300])
    expect(fast.playState).toBe('paused')
    stopped.resume()
    expect(fast.playState).toBe('running')
    expect(fast.currentTime).toBe(500)
  })

  it('stops an animation the copy did not read where it stands, leaves one the consumer paused alone, and revives none cancelled', () => {
    const read = fakeAnimation({ playState: 'running', currentTime: 500 })
    const started = fakeAnimation({ playState: 'running', currentTime: 40 })
    const consumerPaused = fakeAnimation({ playState: 'paused', currentTime: 80 })
    const cancelled = fakeAnimation({ playState: 'running', currentTime: 300 })
    const poses = readMotionPoses(rootWith(read, consumerPaused, cancelled).getAnimations())
    read.currentTime = 600
    consumerPaused.currentTime = 90
    const stopped = stopMotionAt(rootWith(read, started, consumerPaused, cancelled), poses)
    cancelled.playState = 'idle'
    cancelled.currentTime = null
    stopped.moveTo(poses)
    stopped.resume()
    expect(cancelled.playState).toBe('idle')
    expect(cancelled.calls).toEqual(['pause'])
    expect(read.currentTime).toBe(500)
    expect(started.currentTime).toBe(40)
    expect(started.calls).toEqual(['pause', 'play'])
    expect(consumerPaused.currentTime).toBe(90)
    expect(consumerPaused.calls).toEqual([])
  })
})
