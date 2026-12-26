import { describe, expect, it } from 'vitest'
import { createEdgeFade } from './edgeLightLaw'

const FRAME_MS = 16
const onPage = { canvasMayDraw: false, targetInScene: true, progress: 0 }
const inScene = { canvasMayDraw: true, targetInScene: true, progress: 1 }
const landing = { canvasMayDraw: true, targetInScene: false, progress: 0 }

function lifted() {
  const fade = createEdgeFade()
  let time = 0
  const shares: number[] = [fade.step({ ...onPage, time })]
  do {
    time += FRAME_MS
    shares.push(fade.step({ ...inScene, time }))
  } while (fade.moving())
  return { fade, shares, time }
}

describe('createEdgeFade', () => {
  it('shows no light while the page copy shows, then rises to full with no jump', () => {
    const { shares } = lifted()
    expect(shares[0]).toBe(0)
    expect(shares.at(-1)).toBe(1)
    const steps = shares.slice(1).map((share, i) => share - (shares[i] ?? 0))
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...steps)).toBeLessThan(0.2)
  })

  it('holds a landing until the light is out', () => {
    const { fade, time: start } = lifted()
    let time = start
    let share = 1
    while (fade.holdsLanding(time)) {
      time += FRAME_MS
      share = fade.step({ ...landing, time })
    }
    expect(share).toBe(0)
  })

  it('lets a landing go when the Surface stops drawing with its light on', () => {
    const { fade, time } = lifted()
    expect(fade.holdsLanding(time)).toBe(true)
    expect(fade.holdsLanding(time + 1000)).toBe(false)
  })

  it('rises from nothing when it starts on a Surface the canvas already presents', () => {
    const fade = createEdgeFade()
    expect(fade.step({ ...inScene, time: 5000 })).toBe(0)
    expect(fade.moving()).toBe(true)
    expect(fade.step({ ...inScene, time: 5000 + FRAME_MS })).toBeGreaterThan(0)
  })
})
