// @vitest-environment happy-dom
//
// Flight's window-level gesture vs the surface protocol's relays.
//
// Pete's report, verbatim: "when i drag a card, it seems to jump towards the
// top left of the screen, sometimes even getting stuck there as long as i
// move my mouse in a particular way while dragging and then keep it
// stationary." The mechanism: the library retells pointer events into a
// card's parked subtree — hover moves at parked-LOCAL coordinates (the host
// is fixed at page (0,0)) and, on every exit, a three-frame departure burst
// at (−16, −16). Those bubble to window by design, the lab's window listener
// read `e.clientX` off them as if they were the hand, and the drag target
// teleported to the top-left corner — permanently, if the burst was the last
// event before the mouse went still. Measured in Chrome: 32 relayed moves on
// window in one short drag.

import { afterEach, describe, expect, it } from 'vitest'
import { cameraDistance, carryToPlane, planeToScreen } from '@petepetrash/munari/gpu'
import { Quat, Vec3 } from './flightMath'
import { makePlate } from './flightPhysicsLaw'
import { attachFlightGestures, takeHand, type GestureFlight } from './flightGestures'

// The lab's calibration at the reference viewport — the tests hand the
// gesture the same lift-plane carry the Board does.
const CAM_Z = cameraDistance(720, 42)
const VIEWPORT = { left: 0, top: 0, width: 1280, height: 720, cameraZ: CAM_Z }
const LIFT_Z = 96

function makeFlight(
  over: Partial<GestureFlight> = {},
): GestureFlight {
  const plate = makePlate(240, 150)
  plate.p.set(300, -80, 96)
  return {
    id: 'card-1',
    mode: 'held',
    px: 369,
    py: 284,
    downAt: performance.now(),
    downX: 369,
    downY: 284,
    farthest: 0,
    floated: false,
    pointerId: 1,
    pendingDrop: null,
    crumpleHeld: false,
    tossed: false,
    spin: new Vec3(),
    anchor: new Vec3(),
    anchorScroll: 0,
    hold: new Vec3(-40, 20, 0),
    handVel: new Vec3(120, -60, 0),
    plate,
    ...over,
  }
}

/**
 * happy-dom constructs every event with `isTrusted: false` — which is exactly
 * what the library's relays look like. For the hand we shadow the property
 * on the instance, which is also honest: only the platform can mint a trusted
 * event, and the platform is what we are standing in for.
 */
function pointer(type: string, x: number, y: number, trusted: boolean, pointerId = 1) {
  const e = new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId })
  Object.defineProperty(e, 'isTrusted', { value: trusted })
  return e
}

const moves = (calls: readonly string[]) => calls.filter((call) => call.startsWith('moveTo'))

let detach: (() => void) | null = null
afterEach(() => {
  detach?.()
  detach = null
})

function attach(
  flight: { current: GestureFlight | null },
  { drops = false, holds = true }: { drops?: boolean; holds?: boolean } = {},
) {
  const calls: string[] = []
  detach = attachFlightGestures({
    flight,
    dropTarget: (x, y) => {
      calls.push(`dropTarget ${x},${y}`)
      return drops ? { col: 'today', index: Math.floor(y / 100) } : null
    },
    sceneHolds: () => holds,
    moveTo: (col, index) => calls.push(`moveTo ${col},${index}`),
    snapshot: () => calls.push('snapshot'),
    scrollTop: () => 0,
    toLiftPlane: (a) => carryToPlane(a, CAM_Z, LIFT_Z),
    requestFrame: () => calls.push('frame'),
    board: document.body,
  })
  return calls
}

describe('the hand is the only pointer that moves a held card', () => {
  it.each(['pointerup', 'pointercancel'] as const)(
    'a re-grab observes movement and %s before canvas routing consumes the original events',
    (releaseType) => {
      const flight = { current: makeFlight({ floated: true }) }
      attach(flight)
      let claimed = 0
      const route = (event: PointerEvent) => {
        if (!event.isTrusted) return
        claimed++
        event.stopImmediatePropagation()
        // CanvasPointerGate consumes the trusted event at document capture.
        // Its parked-source relay must not overwrite the real hand sample.
        document.body.dispatchEvent(pointer(event.type, -16, -16, false))
      }
      document.addEventListener('pointermove', route, true)
      document.addEventListener(releaseType, route, true)
      try {
        document.body.dispatchEvent(pointer('pointermove', 700, 400, true))
        document.body.dispatchEvent(pointer(releaseType, 700, 400, true))
        expect(claimed).toBe(2)
        expect(flight.current.px).toBe(700)
        expect(flight.current.py).toBe(400)
        expect(flight.current.mode).toBe('home')
        expect(flight.current.plate.v.x).toBe(120)
        expect(flight.current.plate.v.y).toBe(-60)
      } finally {
        document.removeEventListener('pointermove', route, true)
        document.removeEventListener(releaseType, route, true)
      }
    },
  )

  it('detaching stops observing the hand', () => {
    const flight = { current: makeFlight({ floated: true }) }
    attach(flight)
    detach?.()
    detach = null
    document.body.dispatchEvent(pointer('pointermove', 700, 400, true))
    document.body.dispatchEvent(pointer('pointerup', 700, 400, true))
    expect(flight.current.px).toBe(369)
    expect(flight.current.py).toBe(284)
    expect(flight.current.mode).toBe('held')
  })

  it('the departure burst and parked-local retellings do not drag the card to the top-left', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 700, 400, true))

    // What one edge-crossing actually puts on window (captured from Chrome):
    // the hover retold at parked-local coordinates, then the burst.
    window.dispatchEvent(pointer('pointermove', 256, 38, false))
    window.dispatchEvent(pointer('pointermove', -16, -16, false))
    window.dispatchEvent(pointer('pointermove', -16, -16, false))
    window.dispatchEvent(pointer('pointermove', -16, -16, false))

    // The hand has not moved, so neither has the target — the burst being the
    // LAST thing to fire is precisely the "stuck in the corner" report.
    expect(flight.current.px).toBe(700)
    expect(flight.current.py).toBe(400)
  })

  it('a relayed pointerup does not release the hold', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    window.dispatchEvent(pointer('pointerup', -16, -16, false))

    expect(flight.current.mode).toBe('held')
    expect(flight.current.floated).toBe(false)
    expect(flight.current.plate.v.length()).toBe(0)
  })

  it('a second pointer neither moves nor releases the held card', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 900, 600, true, 2))
    window.dispatchEvent(pointer('pointerup', 900, 600, true, 2))
    expect(flight.current.px).toBe(369)
    expect(flight.current.py).toBe(284)
    expect(flight.current.mode).toBe('held')
  })

  it('a pointerup drops the card where the hand lets go, not where it last moved', () => {
    const flight = { current: makeFlight() }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointermove', 500, 300, true))
    window.dispatchEvent(pointer('pointerup', 700, 400, true))
    expect(moves(calls).at(-1)).toBe('moveTo today,4')
  })

  it('a hand still within the tap distance leaves the card in its slot', () => {
    const flight = { current: makeFlight() }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointermove', 372, 286, true))
    expect(moves(calls)).toEqual([])
    window.dispatchEvent(pointer('pointermove', 372, 520, true))
    expect(moves(calls)).toEqual(['moveTo today,5'])
  })

  it('a slow release within the tap distance sends the card home without a drop', () => {
    const flight = { current: makeFlight({ downAt: performance.now() - 400 }) }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointerup', 364, 286, true))
    expect(flight.current.mode).toBe('home')
    expect(moves(calls)).toEqual([])
  })

  it('the board losing the hand sends the card home without dropping it', () => {
    const flight = { current: makeFlight() }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    calls.length = 0
    document.body.dispatchEvent(pointer('lostpointercapture', 700, 400, true))
    expect(flight.current.mode).toBe('home')
    expect(flight.current.pointerId).toBeNull()
    expect(moves(calls)).toEqual([])
  })

  it('a capture lost by another element leaves the hand holding the card', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    const other = document.createElement('div')
    document.body.append(other)
    other.dispatchEvent(pointer('lostpointercapture', 700, 400, true))
    other.remove()
    expect(flight.current.mode).toBe('held')
    expect(flight.current.pointerId).toBe(1)
  })

  it('a cancel sends the card home without dropping it anywhere', () => {
    const flight = { current: makeFlight() }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    calls.length = 0
    window.dispatchEvent(pointer('pointercancel', 700, 400, true))
    expect(flight.current.mode).toBe('home')
    expect(moves(calls)).toEqual([])
    expect(flight.current.pendingDrop).toBeNull()
  })

  it('a release before the scene holds the card waits with the slot under the hand', () => {
    const flight = { current: makeFlight() }
    const calls = attach(flight, { drops: true, holds: false })
    window.dispatchEvent(pointer('pointermove', 600, 380, true))
    window.dispatchEvent(pointer('pointerup', 700, 400, true))
    expect(flight.current.pendingDrop).toEqual({ col: 'today', index: 4 })
    expect(moves(calls)).toEqual([])
  })

  it('a release outside every column, once the scene holds the card, leaves no drop waiting', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 600, 380, true))
    window.dispatchEvent(pointer('pointerup', 700, 400, true))
    expect(flight.current.pendingDrop).toBeNull()
  })

  it('a hand that went past the slop and came back is a drag, not a tap', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 500, 284, true))
    window.dispatchEvent(pointer('pointerup', 370, 285, true))
    expect(flight.current.mode).toBe('home')
    expect(flight.current.floated).toBe(false)
  })

  it('a cancelled press with no travel lands the card instead of floating it', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointercancel', 370, 285, true))
    expect(flight.current.mode).toBe('home')
    expect(flight.current.floated).toBe(false)
  })

  it('a trusted up still ends the gesture: drift past slop throws the card home', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    window.dispatchEvent(pointer('pointerup', 700, 400, true))

    expect(flight.current.mode).toBe('home')
    // The throw carried the hand's velocity — the damper's own vector.
    expect(flight.current.plate.v.x).toBe(120)
    expect(flight.current.plate.v.y).toBe(-60)
  })

  it('a trusted up with no travel is a tap, and parks the card in the air', () => {
    // A quick tap releases MID-RISE: the plate never reached the lift plane.
    const flight = {
      current: makeFlight({
        plate: {
          p: new Vec3(300, -80, 34),
          v: new Vec3(),
          q: new Quat(),
        },
      }),
    }
    const grab = flight.current.hold
      .clone()
      .applyQuaternion(flight.current.plate.q)
      .add(flight.current.plate.p)
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 372, 286, true))
    window.dispatchEvent(pointer('pointerup', 372, 286, true))

    expect(flight.current.mode).toBe('float')
    expect(flight.current.floated).toBe(true)
    // Anchored at the grab point, not the centre — but carried the rest of
    // the way up to the lift plane, where the texture's pin is 1 : 1. The
    // carry preserves the SCREEN position: the card climbs in place instead
    // of sliding sideways, and it does not hang minified at tap height.
    expect(flight.current.anchor.z).toBe(LIFT_Z)
    const before = planeToScreen(grab, VIEWPORT)
    const after = planeToScreen(flight.current.anchor, VIEWPORT)
    expect(after.x).toBeCloseTo(before.x, 10)
    expect(after.y).toBeCloseTo(before.y, 10)
  })
})

describe('escape takes the card from the hand', () => {
  it('lets go of the pointer, so the hand no longer moves the landing card', () => {
    const flight = { current: makeFlight() }
    attach(flight)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(flight.current.pointerId).toBeNull()
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    expect(flight.current.px).toBe(369)
  })
})

describe('the board keeps the hand', () => {
  it('a pointer the board cannot capture leaves the card without a hand', () => {
    const board = document.createElement('div')
    board.hasPointerCapture = () => false
    board.setPointerCapture = () => {
      throw new DOMException('No active pointer with the given id is found.', 'NotFoundError')
    }
    const flight = makeFlight({ mode: 'float', pointerId: null })
    expect(() => takeHand(flight, 7, board)).toThrow('No active pointer')
    expect(flight.pointerId).toBeNull()
    expect(board.hasAttribute('data-hand')).toBe(false)
  })
})

describe('escape lands a floating card', () => {
  it('sends it home and asks for the frame that starts the landing', () => {
    const flight = { current: makeFlight({ mode: 'float', floated: true }) }
    const calls = attach(flight)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(flight.current.mode).toBe('home')
    expect(calls).toContain('frame')
  })
})

describe('a crumpling card is beyond rescue', () => {
  // The delete is the one gesture that removes a card from the scene, and it
  // must be irreversible from the moment the crush begins: escape is "put it
  // back", but there is no back — the board is about to forget the slot.
  it('escape does not resurrect it', () => {
    const flight = { current: makeFlight({ mode: 'crumple' }) }
    attach(flight)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(flight.current.mode).toBe('crumple')
  })

  it('a trusted pointerup on an already-released wad finds nothing to do', () => {
    // The ball has left the hand (a keyboard delete, or a release already
    // handled); a stray up afterwards must not hand it a second throw
    // velocity or park it as a float.
    const flight = { current: makeFlight({ mode: 'crumple' }) }
    attach(flight)
    window.dispatchEvent(pointer('pointermove', 700, 400, true))
    window.dispatchEvent(pointer('pointerup', 700, 400, true))
    expect(flight.current.mode).toBe('crumple')
    expect(flight.current.plate.v.length()).toBe(0)
    expect(flight.current.floated).toBe(false)
    // And it must not mark the flight as tossed — a keyboard delete's rise
    // is the spring steer, and a stray up may not switch it to ballistic.
    expect(flight.current.tossed).toBe(false)
  })

  it('escape does not shake the ball out of the hand either', () => {
    // Irreversible by EVERY input includes the hand that is still holding
    // it: escape neither resurrects the card nor forces the release.
    const flight = { current: makeFlight({ mode: 'crumple', crumpleHeld: true }) }
    attach(flight)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(flight.current.mode).toBe('crumple')
    expect(flight.current.crumpleHeld).toBe(true)
  })
})

describe('the ✕ is a toss, not a timer', () => {
  it('releasing a held crumple hands the wad the throw: velocity and topspin', () => {
    const flight = {
      current: makeFlight({
        mode: 'crumple',
        crumpleHeld: true,
        handVel: new Vec3(300, 0, 0),
        plate: {
          p: new Vec3(300, -80, 55),
          v: new Vec3(900, 0, 0),
          q: new Quat(),
        },
      }),
    }
    attach(flight)
    window.dispatchEvent(pointer('pointerup', 700, 400, true))

    const f = flight.current
    // Still a crumple — the release is the hand letting go, not a mode
    // change; the flight stays owned by the delete until the wad exits.
    expect(f.mode).toBe('crumple')
    expect(f.crumpleHeld).toBe(false)
    expect(f.floated).toBe(false)
    // Released = ballistic, IMMEDIATELY. Without this flag a release during
    // the rise window fell back into the rise's stepFree steer, whose
    // damping ate the throw — measured: a 9148 px/s flick travelled ~450 px
    // before the spring bled it dead. The keyboard delete (never held,
    // never tossed) is the only crumple that spring-rises.
    expect(f.tossed).toBe(true)
    // The velocity handoff is the same one a throw home gets: the damper's
    // own hand vector on top of the plate's.
    expect(f.plate.v.x).toBe(1200)
    // Topspin about ẑ × d̂ for a +x throw is +y; the random wobble is
    // z-only, so x and y are exactly the pure function's verdict.
    expect(f.spin.x).toBeCloseTo(0, 10)
    expect(f.spin.y).toBeCloseTo(Math.min(1200 / 220, 7), 10)
  })

  it('a dead drop still tumbles — lazily, randomly', () => {
    // A plain click: press, no travel, release. The wad gets no throw, but
    // a wad that falls with zero rotation reads as a sprite, so the release
    // rolls the same lazy tumble the keyboard delete gets.
    const flight = {
      current: makeFlight({
        mode: 'crumple',
        crumpleHeld: true,
        handVel: new Vec3(),
      }),
    }
    attach(flight)
    window.dispatchEvent(pointer('pointerup', 369, 284, true))

    expect(flight.current.crumpleHeld).toBe(false)
    expect(flight.current.spin.length()).toBeGreaterThan(0)
  })

  it('a relayed pointerup does not release the ball', () => {
    // The departure burst fires pointer events while the real button is
    // still down; only the hand may open the hand.
    const flight = { current: makeFlight({ mode: 'crumple', crumpleHeld: true }) }
    attach(flight)
    window.dispatchEvent(pointer('pointerup', -16, -16, false))
    expect(flight.current.crumpleHeld).toBe(true)
    expect(flight.current.spin.length()).toBe(0)
  })
})
