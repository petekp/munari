// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PARKED_HOST_ATTRIBUTE,
  createNativePointerRig,
  forwardPointer,
  nativeRideStyle,
  trackFocusModality,
  trackPointerPlace,
} from '@munari/core'
import { pointerSample, realClick, realPointer, realScroll, trusted } from './forwardFixture'

const SELECT = { left: 20, top: 40, width: 100, height: 20 }
const PRESS = { x: 30, y: 50 }
const BESIDE = { x: 150, y: 80 }
const DRAWN = { clientX: 400, clientY: 250 }

let host: HTMLElement
let root: HTMLElement
let select: HTMLSelectElement
let dockScale: number
let isPickerOpen: boolean
let opened: { x: number; y: number }[]
let changes: number
let stop: () => void

const px = (value: string | undefined) => Number.parseFloat(value ?? '') || 0
const hostAt = () => {
  const [x, y] = host.style.translate.split(' ')
  return { x: dockScale * (px(host.style.left) + px(x)), y: dockScale * px(y) }
}
const rectIn = (left: number, top: number, width: number, height: number) => () => {
  const at = hostAt()
  return new DOMRect(at.x + left * dockScale, at.y + top * dockScale, width * dockScale, height * dockScale)
}
const pressedPoint = () => {
  const at = hostAt()
  return { x: at.x + PRESS.x * dockScale, y: at.y + PRESS.y * dockScale }
}
const centre = () => {
  const { left, top, width, height } = select.getBoundingClientRect()
  return { x: left + width / 2, y: top + height / 2 }
}
const nextFrame = () => new Promise((done) => requestAnimationFrame(done))

function relayed(kind: 'down' | 'up', { real = true, pointerType = 'mouse', button = 0, at = PRESS } = {}) {
  if (real) realPointer(kind === 'down' ? 'pointerdown' : 'pointerup', { at: kind === 'down' ? 0 : 50, pointerType, button, ...DRAWN })
  forwardPointer(root, at.x / 200, 1 - at.y / 100, kind, pointerSample({ pointerType, button, buttons: kind === 'down' ? 1 : 0 }))
}

beforeEach(() => {
  stop = trackPointerPlace()
  dockScale = 1
  isPickerOpen = false
  opened = []
  changes = 0
  host = document.createElement('div')
  host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
  host.style.left = '-100000px'
  root = document.createElement('div')
  select = document.createElement('select')
  select.innerHTML = '<option>one</option><option>two</option>'
  root.append(select)
  host.append(root)
  document.body.append(host)
  host.getBoundingClientRect = rectIn(0, 0, 200, 100)
  root.getBoundingClientRect = rectIn(0, 0, 200, 100)
  select.getBoundingClientRect = rectIn(SELECT.left, SELECT.top, SELECT.width, SELECT.height)
  select.showPicker = () => {
    isPickerOpen = true
    opened.push(pressedPoint())
  }
  const matches = select.matches.bind(select)
  vi.spyOn(select, 'matches').mockImplementation((selector: string) => (selector === ':open' ? isPickerOpen : matches(selector)))
  for (const type of ['input', 'change']) select.addEventListener(type, () => changes++)
})

afterEach(async () => {
  expect({ value: select.value, changes }).toEqual({ value: 'one', changes: 0 })
  isPickerOpen = false
  await nextFrame()
  stop()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('when a relayed press opens the picker of a select', () => {
  it('opens at the down of a mouse, after focus', () => {
    relayed('down')
    expect(opened).toHaveLength(1)
    expect(document.activeElement).toBe(select)

    relayed('up')
    expect(opened).toHaveLength(1)
  })

  it('opens once a touch lifts', () => {
    relayed('down', { pointerType: 'touch' })
    expect(opened).toHaveLength(0)

    relayed('up', { pointerType: 'touch' })
    expect(opened).toHaveLength(1)
  })

  it('opens at the click of a tap that landed during a scroll', () => {
    realScroll('scroll', -20)
    relayed('down', { pointerType: 'touch' })
    relayed('up', { pointerType: 'touch' })
    document.dispatchEvent(trusted(new PointerEvent('pointerout', { pointerType: 'touch' })))
    expect(opened).toHaveLength(0)

    realClick()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.x).toBeCloseTo(DRAWN.clientX)
    realScroll('scrollend', 100)
  })

  it.each<[string, () => void, Parameters<typeof relayed>[1]?]>([
    ['its pointerdown is prevented', () => select.addEventListener('pointerdown', (event) => event.preventDefault())],
    ['its mousedown is prevented', () => select.addEventListener('mousedown', (event) => event.preventDefault())],
    ['it is disabled', () => { select.disabled = true }],
    ['it is enabled during the press', () => {
      select.disabled = true
      root.addEventListener('pointerdown', () => { select.disabled = false })
    }],
    ['it is disabled during the press', () => select.addEventListener('mousedown', () => { select.disabled = true })],
    ['another button presses it', () => {}, { button: 2 }],
    ['a script presses it', () => {}, { real: false }],
    ['its picker is already open', () => { isPickerOpen = true }],
  ])('opens none when %s', (_, arrange, press) => {
    arrange()
    relayed('down', press)
    relayed('up', press)

    expect(opened).toHaveLength(0)
  })

  it.each(['mouse', 'touch'])('opens none when a %s presses beside it and lifts over it', (pointerType) => {
    relayed('down', { pointerType, at: BESIDE })
    relayed('up', { pointerType })

    expect(opened).toHaveLength(0)
  })

  it.each<[string, () => void]>([
    ['refuses', () => {
      select.showPicker = () => { throw new DOMException('no user activation', 'NotAllowedError') }
    }],
    ['has no way', () => { Reflect.deleteProperty(select, 'showPicker') }],
  ])('leaves the select focused and its host parked when the browser %s to open one', (_, arrange) => {
    arrange()
    relayed('down')
    relayed('up')

    expect(document.activeElement).toBe(select)
    expect([host.style.left, host.style.translate]).toEqual(['-100000px', ''])
  })
})

describe('when a press lands on a date field', () => {
  let field: HTMLInputElement
  let heard: string[]

  const press = (pointerType: string) => {
    relayed('down', { pointerType })
    relayed('up', { pointerType })
  }

  beforeEach(() => {
    heard = []
    field = document.createElement('input')
    field.type = 'date'
    root.prepend(field)
    field.getBoundingClientRect = select.getBoundingClientRect
    select.getBoundingClientRect = () => new DOMRect()
    field.addEventListener('click', () => heard.push('click'))
    field.showPicker = () => {
      heard.push('picker')
      isPickerOpen = true
      opened.push(pressedPoint())
    }
    const matches = field.matches.bind(field)
    vi.spyOn(field, 'matches').mockImplementation((selector: string) => {
      if (selector === ':open') return isPickerOpen
      return matches(selector.replace(':enabled:read-write', ':not([disabled],[readonly])'))
    })
  })

  it('opens its picker after the click of a tap, with the tapped point under the finger, until it closes', async () => {
    press('touch')
    expect(heard).toEqual(['click', 'picker'])
    expect(opened[0]?.x).toBeCloseTo(DRAWN.clientX)
    expect(opened[0]?.y).toBeCloseTo(DRAWN.clientY)
    await nextFrame()
    expect(pressedPoint().x).toBeCloseTo(DRAWN.clientX)

    isPickerOpen = false
    await nextFrame()
    await nextFrame()
    expect([host.style.left, host.style.translate]).toEqual(['-100000px', ''])
  })

  it('stands under the mouse for its click, in case the browser opens the picker itself', () => {
    let clickedAt = pressedPoint()
    let toldAt = 0
    field.addEventListener('click', (event) => {
      clickedAt = pressedPoint()
      toldAt = event.clientX
    })
    press('mouse')
    expect(clickedAt.x).toBeCloseTo(DRAWN.clientX)
    expect(toldAt).toBeCloseTo(DRAWN.clientX)
    expect(heard).toEqual(['click'])
    expect([host.style.left, host.style.translate]).toEqual(['-100000px', ''])
  })

  it.each<[string, () => void]>([
    ['its click is prevented', () => field.addEventListener('click', (event) => event.preventDefault())],
    ['it is read-only', () => { field.readOnly = true }],
    ['it is disabled', () => { field.disabled = true }],
  ])('opens none when %s', (_, arrange) => {
    arrange()
    press('touch')
    expect(opened).toHaveLength(0)
  })
})

describe('when a key could open the picker of a focused select', () => {
  const AT_DRAWN = { x: 400, y: 250 }
  const AT_PARKED = { x: -99930, y: 50 }
  let drawnAt = AT_DRAWN
  let release: () => void
  let isDrawn: (host: HTMLElement) => boolean

  const keyOn = (target: HTMLElement, type: 'keydown' | 'keyup', key: string, isTrusted = true) => {
    const event = new KeyboardEvent(type, { key, bubbles: true })
    target.dispatchEvent(isTrusted ? trusted(event) : event)
  }
  const key = (type: 'keydown' | 'keyup', name = ' ') => keyOn(select, type, name)

  beforeEach(() => {
    drawnAt = AT_DRAWN
    isDrawn = (asked) => asked === host
    release = trackFocusModality((_, asked) => (isDrawn(asked) ? drawnAt : null))
    select.focus()
  })
  afterEach(() => release())

  it('stands the select where it is drawn by the end of the keydown, until the picker closes', async () => {
    key('keydown')
    expect(centre()).toEqual(AT_DRAWN)

    isPickerOpen = true
    key('keyup')
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_DRAWN)

    isPickerOpen = false
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('stands a date field too', () => {
    const field = document.createElement('input')
    field.type = 'date'
    root.append(field)
    field.getBoundingClientRect = select.getBoundingClientRect
    vi.spyOn(field, 'matches').mockImplementation((selector: string) => selector !== ':open')
    field.focus()
    keyOn(field, 'keydown', ' ')
    expect(centre()).toEqual(AT_DRAWN)
    keyOn(field, 'keyup', ' ')
  })

  it('holds a key that opens nothing until it lifts', async () => {
    key('keydown', 'ArrowDown')
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_DRAWN)

    key('keyup', 'ArrowDown')
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('parks again when the focus leaves with the key still down', async () => {
    key('keydown', 'Tab')
    select.blur()
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('parks again when a picker that kept the keyup closes', async () => {
    key('keydown')
    isPickerOpen = true
    await nextFrame()
    await nextFrame()
    isPickerOpen = false
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('stays put through the repeats of a held key', () => {
    key('keydown', 'ArrowDown')
    drawnAt = { x: 120, y: 90 }
    select.dispatchEvent(trusted(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, repeat: true })))
    expect(centre()).toEqual(AT_DRAWN)
  })

  it('stands on the mesh nearest the pointer when several draw the select', () => {
    const second = { x: 700, y: 400 }
    const releaseSecond = trackFocusModality(() => second)
    realPointer('pointerdown', { at: 0, clientX: 690, clientY: 390 })
    key('keydown')
    expect(centre()).toEqual(second)
    releaseSecond()
  })

  it('parks again when the last binding stops listening with the key down', async () => {
    key('keydown')
    release()
    await nextFrame()
    await nextFrame()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('follows a card that moved since the last key', () => {
    key('keydown')
    key('keyup')
    drawnAt = { x: 120, y: 90 }
    key('keydown')
    expect(centre()).toEqual(drawnAt)
  })

  it.each<[string, () => void]>([
    ['is a modifier', () => key('keydown', 'Shift')],
    ['comes from a script', () => keyOn(select, 'keydown', ' ', false)],
    ['goes to another control', () => {
      const field = root.appendChild(document.createElement('input'))
      field.focus()
      keyOn(field, 'keydown', ' ')
    }],
    ['finds the select drawn nowhere', () => {
      isDrawn = () => false
      key('keydown')
    }],
  ])('leaves the select parked when the key %s', (_, press) => {
    press()
    expect(centre()).toEqual(AT_PARKED)
  })

  it('leaves the select under a riding host, and stands it again once parked', () => {
    const rig = createNativePointerRig(host, root, document.createElement('canvas'))
    rig.ride(nativeRideStyle('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)', 1))
    key('keydown')
    expect([host.style.left, host.style.translate]).toEqual(['0px', ''])

    rig.park()
    expect(centre()).toEqual(AT_PARKED)
    key('keydown')
    expect(centre()).toEqual(AT_DRAWN)
  })
})

describe('where the picker opens', () => {
  it.each([
    { left: '-100000px', scale: 1 },
    { left: '0px', scale: 1 },
    { left: '-100000px', scale: 0.5 },
  ])('opens with the pressed point under the pointer, from left $left in a dock scaled by $scale', ({ left, scale }) => {
    host.style.left = left
    dockScale = scale
    relayed('down')

    expect(opened[0]?.x).toBeCloseTo(DRAWN.clientX)
    expect(opened[0]?.y).toBeCloseTo(DRAWN.clientY)
  })

  it('keeps the host there until the picker closes', async () => {
    relayed('down')
    relayed('up')
    await nextFrame()
    await nextFrame()
    expect(pressedPoint().x).toBeCloseTo(DRAWN.clientX)

    isPickerOpen = false
    await nextFrame()
    await nextFrame()
    expect([host.style.left, host.style.translate]).toEqual(['-100000px', ''])
  })

  it('parks the host where it rested when the native route takes it over an open picker', () => {
    relayed('down')
    const rig = createNativePointerRig(host, root, document.createElement('canvas'))
    rig.ride(nativeRideStyle('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)', 1))
    expect([host.style.left, host.style.translate]).toEqual(['0px', ''])

    rig.park()
    expect([host.style.left, host.style.translate]).toEqual(['-100000px', ''])
  })
})
