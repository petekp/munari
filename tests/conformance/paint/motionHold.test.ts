// @vitest-environment happy-dom
// matchMotion copies numeric timeline times while ignoring non-mutable ScrollTimeline
// percentage values that throw on assignment in Chromium.

import { afterEach, describe, expect, it } from 'vitest'
import { holdMotion, matchMotion, poseTimeAfterStops, releaseMotion, rewindMotion, stopMotionAt } from '@munari/core'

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
          playState: 'running',
          currentTime: scrollProgress,
        },
        {
          animationName: 'pulse',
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
  readonly currentTime: number
  readonly playbackRate?: number
  readonly pending?: boolean
  readonly endTime?: number
  readonly timeline?: { currentTime: number }
}

const pageTimeline = { currentTime: 1000 }

function fakeAnimation(init: FakeAnimationInit) {
  const calls: string[] = []
  const animation = {
    animationName: init.name ?? 'spin',
    playState: init.playState,
    currentTime: init.currentTime,
    playbackRate: init.playbackRate ?? 1,
    pending: init.pending ?? false,
    startTime: null,
    timeline: init.timeline ?? pageTimeline,
    effect: { getComputedTiming: () => ({ endTime: init.endTime ?? Infinity }) },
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

  it('does not pause a reversed animation whose effect never ends', () => {
    const animation = rewound({ playState: 'running', currentTime: 500, playbackRate: -1 }, 900)
    expect(animation.currentTime).toBe(600)
    expect(animation.calls).toEqual([])
  })

  it('runs an animation on from a pose before its start without pausing it', () => {
    const animation = rewound({ playState: 'running', currentTime: 50 }, 900)
    expect(animation.currentTime).toBe(-50)
    expect(animation.calls).toEqual([])
    expect(animation.playState).toBe('running')
  })
})

describe('stopMotionAt', () => {
  const stoppedAt = (init: FakeAnimationInit, at: number) => {
    const animation = fakeAnimation(init)
    Object.defineProperty(document, 'timeline', { value: pageTimeline, configurable: true })
    try {
      return { animation, stopped: stopMotionAt(rootWith(animation), at) }
    } finally {
      Reflect.deleteProperty(document, 'timeline')
    }
  }

  it('moves the stopped motion ahead or back to the pose of another time, scaled by the playback rate', () => {
    const { animation, stopped } = stoppedAt({ playState: 'running', currentTime: 500, playbackRate: 2 }, 900)
    expect(animation.currentTime).toBe(300)
    stopped.moveTo(950)
    expect(animation.currentTime).toBe(400)
    stopped.moveTo(925)
    expect(animation.currentTime).toBe(350)
    expect(animation.playState).toBe('paused')
    stopped.resume()
    expect(animation.playState).toBe('running')
    expect(animation.currentTime).toBe(350)
  })
})

describe('poseTimeAfterStops', () => {
  const stop = { at: 100, from: 600, until: 1100 }

  it('leaves a read untouched when motion never stopped after it', () => {
    expect(poseTimeAfterStops(300, [])).toBe(300)
    expect(poseTimeAfterStops(1200, [stop])).toBe(1200)
  })

  it('moves a pose read before a stop on by the time the stop held it back', () => {
    expect(poseTimeAfterStops(100, [stop])).toBe(1100)
    expect(poseTimeAfterStops(300, [stop])).toBe(1300)
  })

  it('places a pose read during a stop where motion runs on from it', () => {
    expect(poseTimeAfterStops(800, [stop])).toBe(1100)
  })

  it('carries a read through every later stop in order', () => {
    expect(poseTimeAfterStops(100, [stop, { at: 1100, from: 1600, until: 2000 }])).toBe(2000)
    expect(poseTimeAfterStops(800, [stop, { at: 1100, from: 1600, until: 2000 }])).toBe(2000)
  })
})
