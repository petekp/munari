import { afterEach, expect, it, vi } from 'vitest'
import type { RootState } from '@react-three/fiber'
import { Clock } from 'three'
import { settleFrameloop } from './settleFrameloop'

afterEach(() => {
  vi.restoreAllMocks()
})

type FrameClock = Pick<RootState, 'frameloop' | 'setFrameloop' | 'clock'>
type Frameloop = RootState['frameloop']


function fiberFrameClock(now: { ms: number }) {
  vi.spyOn(performance, 'now').mockImplementation(() => now.ms)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const clock = new Clock()
  const modes: Frameloop[] = []
  const state: FrameClock = {
    frameloop: 'demand',
    clock,
    setFrameloop(mode: Frameloop = 'always') {
      modes.push(mode)
      clock.stop()
      clock.elapsedTime = 0
      if (mode !== 'never') {
        clock.start()
        clock.elapsedTime = 0
      }
      state.frameloop = mode
    },
  }
  clock.start()
  return { state, clock, modes }
}

it('keeps the clock running across work-claim switches of a demand canvas', () => {
  const now = { ms: 1000 }
  const { state, clock, modes } = fiberFrameClock(now)
  now.ms = 3000
  clock.getDelta()
  now.ms = 5000
  settleFrameloop(state, 'always')
  expect(clock.elapsedTime).toBe(4)
  now.ms = 5500
  expect(clock.getDelta()).toBe(0.5)
  expect(clock.elapsedTime).toBe(4.5)
  now.ms = 6000
  settleFrameloop(state, 'demand')
  now.ms = 6250
  expect(clock.getDelta()).toBe(0.25)
  expect(clock.elapsedTime).toBe(5.25)
  expect(modes).toEqual(['always', 'demand'])
})

it('asks R3F for nothing when the mode already holds', () => {
  const { state, modes } = fiberFrameClock({ ms: 0 })
  settleFrameloop(state, 'demand')
  settleFrameloop(state, 'demand')
  expect(modes).toEqual([])
})

it('keeps the elapsed time of a stopped never clock without starting it', () => {
  const now = { ms: 0 }
  const { state, clock } = fiberFrameClock(now)
  settleFrameloop(state, 'never')
  clock.elapsedTime = 7
  now.ms = 9000
  settleFrameloop(state, 'always')
  expect(clock.elapsedTime).toBe(7)
  expect(clock.running).toBe(true)
})
