// @vitest-environment happy-dom
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { makeCrossingTestCapture } from './surfaceCrossingTestEngine'
import { landingHarness, roots, submit } from './surfaceLandingTestHost'

const { mountHost } = landingHarness(flushSync)
const NEAR = new DOMRect(100, 100, 200, 120)
const FAR = new DOMRect(100, 5000, 200, 120)

const paintListeners = new Set<() => void>()
let box = NEAR

beforeEach(() => {
  box = NEAR
  const { capture, engine } = makeCrossingTestCapture(vi.fn())
  capture.painted = true
  capture.paintCount = 1
  setCaptureEngine({
    ...engine,
    native: false,
    createSource(...args) {
      const source = engine.createSource(...args)
      return {
        ...source,
        subscribePaint(listener) {
          const heard = () => {
            const receipt = source.currentPaint()
            if (!receipt) throw new Error('The source has no picture')
            listener(receipt)
          }
          paintListeners.add(heard)
          return () => { paintListeners.delete(heard) }
        },
      }
    },
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => box)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function mountShown(canvasId: string) {
  const mounted = mountHost(canvasId, () => () => true)
  const [surface] = mounted.show(['lower'])
  if (!surface) throw new Error('The Surface must register')
  let now = 0
  const frame = () => submit(mounted.host, [[surface, box]], (now += 16))
  for (let count = 0; count < 40; count += 1) frame()
  if (!surface.hears()) throw new Error('The scene must show the Surface')
  return { ...mounted, surface, frame }
}

const paint = () => flushSync(() => { for (const heard of [...paintListeners]) heard() })

it('runs no onFrame and draws nothing past the band, then draws in the first frame back', () => {
  const { shown, frame } = mountShown('rest-past-band')
  box = FAR
  frame()
  const runs = shown.get('lower')?.length
  expect(frame()).toEqual([])
  expect(shown.get('lower')).toHaveLength(runs ?? 0)
  box = NEAR
  expect(frame()).toEqual([0])
})

it('gives a Surface back to the page when it paints past the band', () => {
  const { surface, frame } = mountShown('rest-paint')
  box = FAR
  frame()
  paint()
  for (let count = 0; count < 40; count += 1) frame()
  expect(surface.hears()).toBe(false)
})

it('keeps a Surface that paints after it came back and before its next frame', () => {
  const { surface, frame } = mountShown('rest-return-paint')
  box = FAR
  frame()
  box = NEAR
  paint()
  for (let count = 0; count < 40; count += 1) frame()
  expect(surface.hears()).toBe(true)
})
