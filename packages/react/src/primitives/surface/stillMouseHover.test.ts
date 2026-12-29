// @vitest-environment happy-dom
import { createSurfacePose, nativeRideStyle, trackPointerPlace } from '@munari/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHoveringRig, type HoveringRig } from './stillMouseHover'

const PARKED = 'position: fixed; left: 0px; top: 0px; width: 100px; height: 100px; margin: 0px;'
let host: HTMLElement
let rig: HoveringRig
let stopPlace: () => void

beforeEach(() => {
  document.body.innerHTML = ''
  host = document.createElement('div')
  host.style.cssText = PARKED
  const root = document.createElement('div')
  host.append(root)
  document.body.append(host)
  rig = createHoveringRig(host, root, document.createElement('canvas'))
  stopPlace = trackPointerPlace()
  pointer('pointermove')
})
afterEach(() => {
  rig.park()
  pointer('pointerup')
  stopPlace()
})

function pointer(type: string, buttons = 0, pointerType = 'mouse') {
  const event = new PointerEvent(type, { bubbles: true, clientX: 50, clientY: 50, pointerType, pointerId: 1, buttons })
  Object.defineProperty(event, 'isTrusted', { value: true })
  document.body.dispatchEvent(event)
}

function moveTo(x: number) {
  const pose = { ...createSurfacePose(), quad: [x, 0, x + 100, 0, x + 100, 100, x, 100] }
  rig.ride(nativeRideStyle(`translateX(${x}px)`, 1), pose)
}

/** Whether `act` changed a style that Chrome lays the host out for. */
function laysOut(act: () => void) {
  const boxStyle = () => {
    const box = document.createElement('div')
    box.style.cssText = host.style.cssText
    for (const property of ['transform', 'z-index']) box.style.removeProperty(property)
    return box.style.cssText
  }
  const before = boxStyle()
  act()
  return boxStyle() !== before
}

describe('a native card and a mouse that does not move', () => {
  it('lays the host out only when the card moves over, under or off the mouse', () => {
    const laidOut = [200, 0, 0, 10, 200, 300].map((x) => laysOut(() => moveTo(x)))
    expect(laidOut).toEqual([false, true, false, true, true, false])
  })

  it('lays nothing out while a button is held, or after a finger', () => {
    moveTo(200)
    pointer('pointerdown', 1)
    expect(laysOut(() => moveTo(0))).toBe(false)
    pointer('pointerup', 0, 'touch')
    expect(laysOut(() => moveTo(10))).toBe(false)
  })

  it('leaves a parked host the style it had, once no button is held', () => {
    moveTo(0)
    rig.park()
    expect(host.style.cssText).toBe(PARKED)

    moveTo(0)
    pointer('pointerdown', 1)
    expect(laysOut(() => rig.park())).toBe(false)
    pointer('pointerup')
    expect(host.style.cssText).toBe(PARKED)
  })
})
