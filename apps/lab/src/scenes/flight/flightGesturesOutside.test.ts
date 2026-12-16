// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { attach, detachGestures, makeFlight, pointer } from './flightGesturesFixture'

afterEach(detachGestures)

describe('a press relayed onto another card lands a floating card', () => {
  function relayedSetup() {
    const float = makeFlight({ mode: 'float', floated: true, pointerId: null })
    const landing = makeFlight({ id: 'card-2', mode: 'home', pointerId: null })
    const calls = attach({ current: float }, { also: [landing] })
    const card = document.createElement('div')
    card.dataset.card = 'card-2'
    const done = document.createElement('input')
    card.append(done)
    document.body.append(card)
    const reached: string[] = []
    for (const type of ['pointerdown', 'click']) done.addEventListener(type, () => reached.push(type))
    return { float, calls, card, done, reached }
  }
  afterEach(() => document.querySelector('[data-card="card-2"]')?.remove())

  it('lands the float and keeps the press from the card', () => {
    const { float, calls, done, reached } = relayedSetup()
    done.dispatchEvent(pointer('pointerdown', 40, 30, false))
    expect(float.mode).toBe('home')
    expect(calls).toContain('frame')
    expect(reached).toEqual([])
  })

  it('holds back the relayed click of that press and nothing after it', () => {
    const { done, reached } = relayedSetup()
    done.dispatchEvent(pointer('pointerdown', 40, 30, false))
    window.dispatchEvent(pointer('pointerup', 660, 210, true))
    done.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    done.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(reached).toEqual(['click'])
  })

  it('holds back a click that comes after the release, until the hold ends', () => {
    vi.useFakeTimers()
    try {
      const { float, done, reached } = relayedSetup()
      document.body.dispatchEvent(pointer('pointerdown', 900, 600, true))
      window.dispatchEvent(pointer('pointerup', 900, 600, true))
      vi.advanceTimersByTime(150)
      done.dispatchEvent(pointer('click', 40, 30, true))
      expect(reached).toEqual([])
      float.mode = 'float'
      document.body.dispatchEvent(pointer('pointerdown', 900, 600, true))
      window.dispatchEvent(pointer('pointerup', 900, 600, true))
      vi.advanceTimersByTime(400)
      done.dispatchEvent(pointer('click', 40, 30, true))
      expect(reached).toEqual(['click'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves a plain click alone after a press the page took', () => {
    const { float, done, reached } = relayedSetup()
    document.body.dispatchEvent(pointer('pointerdown', 900, 600, true))
    window.dispatchEvent(pointer('pointerup', 900, 600, true))
    done.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(float.mode).toBe('home')
    expect(reached).toEqual(['click'])
  })
})

describe('a press on a control drawn above the scene', () => {
  afterEach(() => document.querySelector('[data-above-scene]')?.remove())

  it('lands a floating card and still reaches the control with its click', () => {
    const float = makeFlight({ mode: 'float', floated: true, pointerId: null })
    attach({ current: float })
    const bar = document.createElement('div')
    bar.dataset.aboveScene = ''
    const undo = document.createElement('button')
    bar.append(undo)
    document.body.append(bar)
    const reached: string[] = []
    for (const type of ['pointerdown', 'click']) undo.addEventListener(type, () => reached.push(type))
    undo.dispatchEvent(pointer('pointerdown', 500, 780, true))
    window.dispatchEvent(pointer('pointerup', 500, 780, true))
    undo.dispatchEvent(pointer('click', 500, 780, true))
    expect(float.mode).toBe('home')
    expect(reached).toEqual(['pointerdown', 'click'])
  })
})
