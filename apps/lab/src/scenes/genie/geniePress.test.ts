import { describe, expect, it } from 'vitest'
import { restingDrive } from './genieDrive'
import type { GenieFlight } from './genieFlight'
import { GENIE_DEFAULTS } from './genieLaw'
import type { WinId } from './GenieGestures'
import { dockAfterLoss, dropPressed, pressedFlight, takenOff, type Air, type Airborne } from './geniePress'

const f: GenieFlight = {
  w: 300, h: 200, fromDeskX: 0, fromDeskY: 0, markHalf: 10, duration: 0.5, shade: [1, 1],
  params: { ...GENIE_DEFAULTS, w: 300, h: 200, dockX: 0, dockY: -300, slotHalf: 10 },
}

describe('a flight readied at the press', () => {
  it('leaves nothing behind when nothing claims it', () => {
    let held = true
    let air: Air = { cerchio: { direction: 'restoring', requestedPresentation: 'scene', prepared: true } }
    const flights = new Map<WinId, Airborne>([['cerchio', pressedFlight(1, f, 'restoring', () => { held = false })]])
    dropPressed(flights, (update) => { air = update(air) }, 'cerchio')
    expect({ held, air, flights: flights.size }).toEqual({ held: false, air: {}, flights: 0 })
  })

  it('does not end a flight that has taken off', () => {
    const flights = new Map<WinId, Airborne>([['cerchio', { flightId: 1, f, drive: restingDrive(), claim: null }]])
    dropPressed(flights, () => { throw new Error('the flight was dropped') }, 'cerchio')
    expect(flights.has('cerchio')).toBe(true)
  })

  it('is not in the air', () => {
    const flying = { direction: 'minimizing', requestedPresentation: 'scene' } as const
    expect(takenOff({ scheda: flying, cerchio: { ...flying, prepared: true } })).toEqual({ scheda: flying })
  })

  it('stays in the dock when the renderer is lost, and a window in flight returns to the desk', () => {
    const flights = new Map<WinId, Airborne>([
      ['cerchio', pressedFlight(1, f, 'restoring', () => {})],
      ['triangolo', { flightId: 2, f, drive: restingDrive(), claim: null }],
    ])
    expect(dockAfterLoss(['quadrato', 'cerchio', 'triangolo'], flights)).toEqual(['quadrato', 'cerchio'])
  })
})
