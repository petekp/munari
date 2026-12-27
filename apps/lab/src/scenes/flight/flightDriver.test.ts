// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/gpu'
import { CRUMPLE_CRUSH_T } from './flightCrumpleLaw'
import { Vec3 } from './flightMath'
import { createCrumpleFlight, reverseCrumple } from './flightCrumple'
import { createHeldFlight, regrabFlight, releaseAim, resetReleaseSample, sampleRelease, stepFlightMode } from './flightDriver'

const VIEWPORT = { left: 0, top: 0, width: 1280, height: 720, cameraX: 0, cameraY: 0, cameraZ: cameraDistance(720, 42) }

function move(x: number, y: number, timeStamp: number): PointerEvent {
  const event = new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: 1 })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return event
}

function release(x: number, y: number, timeStamp: number): PointerEvent {
  const event = new PointerEvent('pointerup', { clientX: x, clientY: y, pointerId: 1 })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return event
}

function velocityX(fromX: number, toX: number, seconds: number, z = 0): number {
  const from = screenToPlane(fromX, 120, VIEWPORT, z, new Vec3())
  const to = screenToPlane(toX, 120, VIEWPORT, z, new Vec3())
  return (to.x - from.x) / seconds
}

describe('release velocity after the hand takes hold again', () => {
  it('measures the first move from the trusted press', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    resetReleaseSample(flight, { x: 150, y: 120, at: 2000 })
    sampleRelease(flight, move(170, 120, 2016), VIEWPORT)
    expect(flight.releaseVel.x).toBeCloseTo(velocityX(150, 170, 0.016), 6)
  })

  it('without a trusted press, starts from the first trusted sample, whatever its time', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    resetReleaseSample(flight, null)
    sampleRelease(flight, move(155, 120, 900), VIEWPORT)
    expect(flight.releaseVel.length()).toBe(0)

    sampleRelease(flight, move(165, 120, 916), VIEWPORT)
    expect(flight.releaseVel.x).toBeCloseTo(velocityX(155, 165, 0.016), 6)
    expect(flight.releaseVel.y).toBeCloseTo(0, 6)
  })
})

describe('the release velocity of a flick', () => {
  const speed = 1000
  function flick(frameMs: number, releaseAfterMs: number) {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    resetReleaseSample(flight, { x: 150, y: 120, at: 2000 })
    let x = 150
    let at = 2000
    for (let frame = 0; frame < 8; frame++) {
      at += frameMs
      x += (speed * frameMs) / 1000
      sampleRelease(flight, move(x, 120, at), VIEWPORT)
    }
    sampleRelease(flight, release(x, 120, at + releaseAfterMs), VIEWPORT)
    return { measured: flight.releaseVel.x, hand: velocityX(150, 150 + speed, 1) }
  }

  it('keeps the throw when the release lands up to two frames after the last move, at 60 and 120 Hz', () => {
    for (const frameMs of [1000 / 60, 1000 / 120]) {
      for (const releaseAfterMs of [0, frameMs, 2 * frameMs]) {
        const { measured, hand } = flick(frameMs, releaseAfterMs)
        expect(measured / hand, `${frameMs.toFixed(1)} ms frames, released ${releaseAfterMs.toFixed(1)} ms after the last move`).toBeGreaterThan(0.95)
      }
    }
  })

  it('reads a hand that stopped before letting go as still', () => {
    expect(flick(1000 / 60, 60).measured).toBe(0)
  })
})

describe('how long the hand has been down', () => {
  it('counts from the time of the press, on a first grab and a re-grab', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    expect(flight.downAt).toBe(1000)
    regrabFlight(flight, 0, 0, VIEWPORT, { x: 150, y: 120, at: 2000 })
    expect(flight.downAt).toBe(2000)
  })
})

describe('a floating card taken back into the hand', () => {
  it('reads the hand on the plane the card flies on, however briefly the tap that floated it lifted', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    flight.mode = 'float'
    flight.plate.p.z = 96
    flight.lift = 0.1
    regrabFlight(flight, 0, 0, VIEWPORT, { x: 150, y: 120, at: 2000 })
    sampleRelease(flight, move(170, 120, 2016), VIEWPORT)
    expect(flight.releaseVel.x).toBeCloseTo(velocityX(150, 170, 0.016, 96), 6)
  })

  it('drops the Move it was flying home for, since the hand now decides', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    flight.mode = 'home'
    flight.pendingMove = { column: 'today', position: 0 }
    regrabFlight(flight, 0, 0, VIEWPORT, { x: 150, y: 120, at: 2000 })
    expect(flight.pendingMove).toBeNull()
  })
})

describe('where a release carries its card', () => {
  it('projects the hand half a second along its screen velocity, whatever the altitude', () => {
    for (const z of [0, 96]) {
      const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
      flight.plate.p.z = z
      flight.lift = z === 0 ? 0 : 1
      resetReleaseSample(flight, { x: 150, y: 120, at: 2000 })
      sampleRelease(flight, move(166, 104, 2016), VIEWPORT)
      flight.px = 166
      flight.py = 104
      const aim = releaseAim(flight, VIEWPORT)
      expect(aim.x - 166).toBeCloseTo(499, 0)
      expect(aim.y - 104).toBeCloseTo(-499, 0)
    }
  })

  it('a still release lands where the hand lets go', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    flight.px = 400
    flight.py = 300
    expect(releaseAim(flight, VIEWPORT)).toEqual({ x: 400, y: 300 })
  })
})

describe('a card sent home', () => {
  const step = (z: number) => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    flight.mode = 'home'
    flight.plate.p.z = z
    let landed = false
    stepFlightMode(flight, 0.016, VIEWPORT, 0, false, () => null, () => 0, () => {}, () => {
      landed = true
    })
    return landed
  }

  it('has landed at once when its page never handed it to the scene', () => {
    expect(step(0)).toBe(true)
  })

  it('keeps flying when the scene stops drawing it in the air', () => {
    expect(step(40)).toBe(false)
  })
})

describe('a crumpled card', () => {
  const slot = new DOMRect(100, 100, 240, 150)

  function drop() {
    const f = createCrumpleFlight('card', slot, { clientX: 320, clientY: 110, timeStamp: 0 }, VIEWPORT)
    f.crumpleHeld = false
    f.crumpleT = CRUMPLE_CRUSH_T
    f.spin.z = 4
    return f
  }

  it('spins around the wad without pulling a vertical drop sideways', () => {
    const f = drop()
    const centre = () => f.wadAt.clone().applyQuaternion(f.plate.q).add(f.plate.p)
    const start = centre()
    for (let i = 0; i < 12; i++) {
      stepFlightMode(f, 0.016, VIEWPORT, 1, i === 0, () => slot, () => 0, () => {}, () => {})
      expect(centre().x).toBeCloseTo(start.x)
    }
    expect(centre().y).toBeLessThan(start.y)
    expect(f.plate.q.z).not.toBe(0)
  })

  it('brings the same wad back, unfolds, then lands once in the current slot', () => {
    const f = drop()
    const seed = f.wadSeed
    const grip = f.wadAt.clone()
    let removed = false
    let landed = 0
    let target = slot
    const advance = (crossing: number) => stepFlightMode(f, 0.016, VIEWPORT, crossing, false,
      () => target, () => 0, () => { removed = true }, () => { landed++ })
    for (let i = 0; i < 120 && !removed; i++) advance(1)
    expect(removed).toBe(true)
    const departureY = f.plate.p.y
    f.ending = f.deleting = true
    reverseCrumple(f)
    for (let i = 0; i < 60; i++) expect(advance(0)).toBe(1)
    expect(f.plate.p.y).toBe(departureY)
    expect(f.plate.v.y).toBeGreaterThan(0)
    expect(f.plate.w.z).toBeLessThan(0)
    let crush = advance(1)
    expect(crush).toBe(1)
    let opened = false
    for (let i = 0; i < 120; i++) {
      if (i === 15) target = new DOMRect(110, 340, 240, 150)
      const next = advance(1)
      expect(next).toBeLessThanOrEqual(crush)
      if (next > 0 && next < 1) opened = true
      if (next > 0) expect(landed).toBe(0)
      crush = next
    }
    expect(opened).toBe(true)
    expect(landed).toBe(1)
    expect(f.wadSeed).toBe(seed)
    expect(f.wadAt).toEqual(grip)
    const home = screenToPlane(230, 415, VIEWPORT, 0, new Vec3())
    expect(f.plate.p.distanceTo(home)).toBeLessThan(1)
  })
})

describe('a crumple called off before its wad formed', () => {
  it('unfolds over its slot and lands only once the sheet is flat', () => {
    const slot = new DOMRect(100, 100, 240, 150)
    const flight = createHeldFlight('card-1', slot, 150, 120, 1000, VIEWPORT)
    flight.mode = 'home'
    flight.crumpleT = 0.5
    let landedAfter = -1
    for (let frame = 1; frame <= 60 && landedAfter < 0; frame++) {
      stepFlightMode(flight, 0.016, VIEWPORT, 1, frame === 1, () => slot, () => 0, () => {}, () => {
        landedAfter = frame
      })
    }
    expect(landedAfter).toBe(Math.ceil(0.5 / 0.016))
  })

  it('stops crushing once the hand has dragged, so a slow slide off cannot run out the clock', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    flight.mode = 'crumple'
    flight.crumpleHeld = true
    flight.crumpleT = 0.3
    flight.farthest = 20
    for (let frame = 0; frame < 60; frame++) {
      stepFlightMode(flight, 0.016, VIEWPORT, 1, frame === 0, () => null, () => 0, () => {}, () => {})
    }
    expect(flight.crumpleT).toBe(0.3)
    flight.farthest = 2
    stepFlightMode(flight, 0.016, VIEWPORT, 1, false, () => null, () => 0, () => {}, () => {})
    expect(flight.crumpleT).toBeCloseTo(0.316, 6)
  })

  it('balls a sheet crumpled from rest up around the press, not the card centre', () => {
    const flight = createCrumpleFlight('card-1', new DOMRect(100, 100, 240, 150), { clientX: 320, clientY: 110, timeStamp: 1000 }, VIEWPORT)
    expect(flight.wadAt.x).toBeCloseTo(100, 6)
    expect(flight.wadAt.y).toBeCloseTo(65, 6)
  })

  it('stops the crush clock at the wad, so a call-off after a long hold unfolds at once', () => {
    const flight = createCrumpleFlight('card-1', new DOMRect(100, 100, 240, 150), { clientX: 320, clientY: 110, timeStamp: 1000 }, VIEWPORT)
    for (let frame = 0; frame < 300; frame++) {
      stepFlightMode(flight, 0.016, VIEWPORT, 1, frame === 0, () => null, () => 0, () => {}, () => {})
    }
    expect(flight.crumpleT).toBe(CRUMPLE_CRUSH_T)
    flight.mode = 'home'
    flight.crumpleHeld = false
    stepFlightMode(flight, 0.016, VIEWPORT, 1, false, () => new DOMRect(100, 100, 240, 150), () => 0, () => {}, () => {})
    expect(flight.crumpleT).toBeLessThan(CRUMPLE_CRUSH_T)
  })
})
