// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PARKED_HOST_ATTRIBUTE, clearPointerState, forwardPointer, isRelayed, trackPointerPlace } from '@munari/core'
import { trusted } from './forwardFixture'

interface Point {
  readonly x: number
  readonly y: number
}

const CARD = { width: 200, height: 100 }
const SELECT = { left: 20, top: 40, width: 100, height: 20 }
const ON_SELECT = { x: 330, y: 250 }
const BESIDE_SELECT = { x: 480, y: 250 }
const OFF_CARD = { x: 700, y: 500 }
const PARKED = ['-100000px', '', '']

let wrapper: HTMLElement
let canvas: HTMLCanvasElement
let host: HTMLElement
let root: HTMLElement
let select: HTMLSelectElement
let control: HTMLElement
let card: Point
let isPickerOpen: boolean
let under: Element | null
let bar: HTMLElement | null
let canvasHeard: string[]
let contentHeard: { type: string; isRelayed: boolean }[]
let stops: (() => void)[]

const px = (value: string | undefined) => Number.parseFloat(value ?? '') || 0
const hostAt = () => {
  const [x, y] = host.style.translate.split(' ')
  return { x: px(host.style.left) + px(x), y: px(y) }
}
const rectIn = (left: number, top: number, width: number, height: number) => () => {
  const at = hostAt()
  return new DOMRect(at.x + left, at.y + top, width, height)
}
const contains = (element: Element, { x, y }: Point) => {
  const box = element.getBoundingClientRect()
  return x >= box.left && x < box.right && y >= box.top && y < box.bottom
}
const elementsAt = (at: Point): Element[] => {
  const content = contains(host, at) ? [...(contains(control, at) ? [control] : []), root, host] : []
  const page = [...(bar ? [bar] : []), ...(at.x < 600 ? [canvas, wrapper] : []), document.body]
  return px(host.style.zIndex) > 0 ? [...content, ...page] : [...page, ...content]
}
const topmostAt = (at: Point): Element => elementsAt(at)[0] ?? document.body
const styles = () => [host.style.left, host.style.translate, host.style.zIndex]
const selectCentre = () => {
  const box = select.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}
const frames = async () => {
  for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done))
}

function dispatch(type: string, target: Element, at: Point, init: PointerEventInit = {}) {
  const full = { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...init }
  const event = trusted(type.startsWith('pointer') ? new PointerEvent(type, full) : new MouseEvent(type, full))
  target.dispatchEvent(event)
  return event
}

function mouse(act: 'move' | 'down' | 'up', at: Point, init: PointerEventInit = {}) {
  const target = topmostAt(at)
  if (under && under !== target) {
    for (const kind of ['pointer', 'mouse']) {
      dispatch(`${kind}out`, under, at, { ...init, relatedTarget: target })
      dispatch(`${kind}over`, target, at, { ...init, relatedTarget: under })
    }
  }
  under = target
  const button = { button: act === 'move' ? -1 : 0, buttons: act === 'down' ? 1 : 0, ...init }
  dispatch(`pointer${act}`, target, at, button)
  return dispatch(`mouse${act}`, target, at, button)
}

async function hover(at = ON_SELECT, init?: PointerEventInit) {
  mouse('move', at, init)
  await vi.dynamicImportSettled()
  mouse('move', at, init)
}

beforeEach(() => {
  stops = [trackPointerPlace()]
  isPickerOpen = false
  under = null
  bar = null
  canvasHeard = []
  contentHeard = []
  card = { x: 300, y: 200 }
  wrapper = document.createElement('div')
  canvas = document.createElement('canvas')
  wrapper.append(canvas)
  host = document.createElement('div')
  host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
  host.style.left = '-100000px'
  root = document.createElement('div')
  select = document.createElement('select')
  select.size = 0
  select.innerHTML = '<option>one</option><option>two</option>'
  root.append(select)
  control = select
  host.append(root)
  document.body.append(host, wrapper)
  host.getBoundingClientRect = rectIn(0, 0, CARD.width, CARD.height)
  root.getBoundingClientRect = rectIn(0, 0, CARD.width, CARD.height)
  select.getBoundingClientRect = rectIn(SELECT.left, SELECT.top, SELECT.width, SELECT.height)
  document.elementsFromPoint = (x, y) => elementsAt({ x, y })
  const matches = select.matches.bind(select)
  vi.spyOn(select, 'matches').mockImplementation((selector: string) => (selector === ':open' ? isPickerOpen : matches(selector)))

  const relay = (kind: 'move' | 'down' | 'up' | 'cancel') => (event: PointerEvent) => {
    canvasHeard.push(event.type)
    const u = (event.clientX - card.x) / CARD.width
    const v = 1 - (event.clientY - card.y) / CARD.height
    if (u < 0 || u > 1 || v < 0 || v > 1) clearPointerState(root)
    else forwardPointer(root, u, v, kind, event)
    if (kind === 'down') event.preventDefault()
  }
  canvas.addEventListener('pointermove', relay('move'))
  canvas.addEventListener('pointerdown', relay('down'))
  canvas.addEventListener('pointerup', relay('up'))
  canvas.addEventListener('pointercancel', relay('cancel'))
  canvas.addEventListener('pointercancel', () => clearPointerState(root))
  for (const type of ['mousedown', 'mouseup']) canvas.addEventListener(type, () => canvasHeard.push(type))
  canvas.addEventListener('pointerout', (event) => canvasHeard.push(event.type))
  wrapper.addEventListener('pointerleave', (event) => {
    canvasHeard.push(event.type)
    clearPointerState(root)
  })
  for (const type of ['pointermove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'pointercancel']) {
    select.addEventListener(type, (event) => contentHeard.push({ type, isRelayed: isRelayed(event) }))
  }
})

afterEach(async () => {
  isPickerOpen = false
  clearPointerState(root)
  await frames()
  dispatch('mouseover', document.body, OFF_CARD)
  for (const stop of stops) stop()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('when a mouse hovers a select whose picker the page cannot open', () => {
  it('stands the hovered point of the select under the mouse, and parks once the mouse leaves it', async () => {
    await hover()
    expect(topmostAt(ON_SELECT)).toBe(select)
    expect(selectCentre()).toEqual({ x: 370, y: 250 })

    mouse('move', BESIDE_SELECT)
    await frames()
    expect(styles()).toEqual(PARKED)
  })

  it('leaves the browser its own press, and ends the relayed one as the picker opens', async () => {
    await hover()
    const mousedown = mouse('down', ON_SELECT)

    expect(mousedown.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(select)
    expect(contentHeard.every((event) => event.isRelayed)).toBe(true)
    expect(contentHeard.map(({ type }) => type).filter((type) => type !== 'pointermove')).toEqual(['pointerdown', 'mousedown', 'pointercancel'])
    expect(select.hasAttribute('data-active')).toBe(false)
    expect(select.hasAttribute('data-hover')).toBe(true)
  })

  it('keeps the card hearing the mouse, with no departure', async () => {
    await hover()
    canvasHeard = []
    mouse('move', { x: ON_SELECT.x + 5, y: ON_SELECT.y })
    mouse('move', { x: ON_SELECT.x + 9, y: ON_SELECT.y })

    expect(canvasHeard).toEqual(['pointermove', 'pointermove'])
    expect(select.hasAttribute('data-hover')).toBe(true)
  })

  it('tells the canvas once when the mouse goes from the select to the page', async () => {
    await hover()
    canvasHeard = []
    mouse('move', OFF_CARD)
    await frames()

    expect(canvasHeard).toEqual(['pointerout', 'pointerleave'])
    expect(select.hasAttribute('data-hover')).toBe(false)
    expect(styles()).toEqual(PARKED)
  })

  it('stays under an open picker, and parks once it closes', async () => {
    await hover()
    mouse('down', ON_SELECT)
    isPickerOpen = true
    mouse('up', ON_SELECT)
    mouse('move', OFF_CARD)
    await frames()
    expect(selectCentre()).toEqual({ x: 370, y: 250 })

    isPickerOpen = false
    await frames()
    expect(styles()).toEqual(PARKED)
  })

  it('opens again for the next press when the picker took the release, and the browser leaves out its pointerdown', async () => {
    await hover()
    mouse('down', ON_SELECT)
    mouse('move', ON_SELECT)
    contentHeard = []
    dispatch('pointermove', topmostAt(ON_SELECT), ON_SELECT, { button: 0, buttons: 1 })
    const mousedown = dispatch('mousedown', topmostAt(ON_SELECT), ON_SELECT, { button: 0, buttons: 1 })

    expect(mousedown.defaultPrevented).toBe(false)
    expect(contentHeard.map(({ type }) => type)).toEqual(['pointerdown', 'mousedown', 'pointercancel', 'pointermove'])
  })

  it.each([
    ['ends the pointer capture when the press opens the picker', 0, null],
    ['keeps the pointer capture of a press that opens none', 2, 1],
  ])('%s', async (_, button, expected) => {
    let captured: number | null = null
    canvas.addEventListener('pointerdown', (event) => { captured = event.pointerId })
    canvas.hasPointerCapture = (pointerId) => captured === pointerId
    canvas.releasePointerCapture = () => { captured = null }
    await hover()
    dispatch('pointerdown', select, ON_SELECT, { button, buttons: button === 0 ? 1 : 2 })
    expect(captured).toBe(1)
    dispatch('mousedown', select, ON_SELECT, { button, buttons: button === 0 ? 1 : 2 })
    expect(captured).toBe(expected)
  })

  it('follows a card that moves under the mouse', async () => {
    await hover()
    card = { x: 280, y: 195 }
    mouse('move', ON_SELECT)
    const mousedown = mouse('down', ON_SELECT)

    expect(mousedown.defaultPrevented).toBe(false)
    expect(selectCentre()).toEqual({ x: 350, y: 245 })
  })

  it('follows a card that moved with no mouse event before the press', async () => {
    await hover()
    card = { x: 290, y: 200 }
    const mousedown = mouse('down', ON_SELECT)

    expect(mousedown.defaultPrevented).toBe(false)
    expect(selectCentre()).toEqual({ x: 360, y: 250 })
  })

  it('sends the canvas no mouse event of a press that the canvas prevented', async () => {
    await hover()
    canvasHeard = []
    mouse('down', ON_SELECT)

    expect(canvasHeard).toEqual(['pointerdown', 'pointercancel', 'pointermove'])
  })

  it.each(['div', 'canvas'])('parks when the mouse moves onto a %s drawn over the canvas', async (tag) => {
    await hover()
    bar = document.createElement(tag)
    mouse('move', { x: ON_SELECT.x + 5, y: ON_SELECT.y })

    expect(styles()).toEqual(PARKED)
    expect(canvasHeard.at(-1)).toBe('pointermove')
  })

  it('parks when part of the page covers the canvas under a still mouse', async () => {
    await hover()
    bar = document.createElement('div')
    await frames()

    expect(styles()).toEqual(PARKED)
  })

  it('gives a covered canvas no press', async () => {
    await hover()
    bar = document.createElement('div')
    canvasHeard = []

    expect(mouse('down', ON_SELECT).defaultPrevented).toBe(true)
    expect(canvasHeard).toEqual([])
    expect(contentHeard.map(({ type }) => type)).not.toContain('pointerdown')
    expect(styles()).toEqual(PARKED)
  })

  it('opens none when the card moved so that the press lands beside the select', async () => {
    await hover()
    card = { x: 180, y: 200 }
    expect(mouse('down', ON_SELECT).defaultPrevented).toBe(true)
  })

  it.each<[string, () => void, PointerEventInit?]>([
    ['its pointerdown is prevented', () => select.addEventListener('pointerdown', (event) => event.preventDefault())],
    ['its mousedown is prevented', () => select.addEventListener('mousedown', (event) => event.preventDefault())],
    ['it is disabled during the press', () => select.addEventListener('mousedown', () => { select.disabled = true })],
    ['another button presses it', () => {}, { button: 2, buttons: 2 }],
  ])('opens none when %s', async (_, arrange, press) => {
    arrange()
    await hover()
    expect(mouse('down', ON_SELECT, press).defaultPrevented).toBe(true)
  })

  it.each<[string, () => void, PointerEventInit?]>([
    ['the page can open its picker', () => { select.showPicker = () => {} }],
    ['a touch is over it', () => {}, { pointerType: 'touch' }],
    ['it is disabled', () => { select.disabled = true }],
    ['it is a listbox', () => { select.size = 4 }],
  ])('stays parked when %s', async (_, arrange, init) => {
    arrange()
    await hover(ON_SELECT, init)
    expect(styles()).toEqual(PARKED)
  })
})

describe('when a mouse is over a field in which the browser draws buttons', () => {
  let field: HTMLInputElement
  let isPressed: boolean
  let isEditable: boolean

  beforeEach(() => {
    isPressed = false
    isEditable = true
    field = document.createElement('input')
    field.type = 'search'
    field.value = 'a query'
    field.getBoundingClientRect = rectIn(SELECT.left, SELECT.top, SELECT.width, SELECT.height)
    const matches = field.matches.bind(field)
    vi.spyOn(field, 'matches').mockImplementation((selector: string) => {
      if (selector === ':active') return isPressed
      return selector === ':enabled:read-write' ? isEditable : matches(selector)
    })
    select.replaceWith(field)
    control = field
  })

  it.each<[string, string, string, boolean, boolean]>([
    ['stands', 'an empty number field', 'number', true, true],
    ['stands', 'an empty date field', 'date', true, true],
    ['parks', 'a read-only number field', 'number', false, false],
    ['parks', 'an empty search field', 'search', true, false],
  ])('%s %s', async (_, __, type, editable, stands) => {
    field.type = type
    field.value = ''
    isEditable = editable
    await hover()
    expect(topmostAt(ON_SELECT) === field).toBe(stands)
  })

  it('leaves a press on the field to the content when an ancestor captures the pointer', async () => {
    const heard: string[] = []
    for (const type of ['pointermove', 'pointerup']) root.addEventListener(type, (event) => heard.push(`${type} ${isRelayed(event)}`))
    await hover()
    isPressed = true
    mouse('down', ON_SELECT)
    heard.length = 0
    canvasHeard = []
    dispatch('pointermove', root, OFF_CARD, { buttons: 1 })
    dispatch('pointerup', root, OFF_CARD)
    isPressed = false
    expect(heard).toEqual(['pointermove false', 'pointerup false'])
    expect(canvasHeard).toEqual([])
  })

  it('keeps the field under the mouse until the release, through moves and an emptied value', async () => {
    await hover()
    expect(topmostAt(ON_SELECT)).toBe(field)
    isPressed = true
    mouse('down', ON_SELECT)
    canvasHeard = []
    field.value = ''
    await frames()
    mouse('move', { x: ON_SELECT.x + 1, y: ON_SELECT.y }, { buttons: 1 })
    await frames()
    expect(topmostAt(ON_SELECT)).toBe(field)
    expect(canvasHeard).toEqual([])
    mouse('up', ON_SELECT)
    isPressed = false
    await frames()
    expect(styles()).toEqual(PARKED)
  })
})
