// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForwardPointerSample } from '@munari/core'
import { ROOT, box, installForwardFixture, pointerSample, root } from './forwardFixture'

installForwardFixture()

const [LEFT, TOP, RIGHT, BOTTOM] = [20, 200, 236, 220]
const THUMB_PX = 16
const PX_PER_STEP = (RIGHT - LEFT - THUMB_PX) / 100

let slider: HTMLInputElement
let forward: typeof import('@munari/core').forwardPointer
let heard: string[]

const send = (kind: 'move' | 'down' | 'up' | 'cancel', x: number, sample: Partial<ForwardPointerSample> = {}, y = TOP + 10) =>
  forward(root, x / ROOT.right, 1 - y / ROOT.bottom, kind, pointerSample({ buttons: kind === 'up' || kind === 'cancel' ? 0 : 1, ...sample }))
const at = (value: number) => LEFT + THUMB_PX / 2 + value * PX_PER_STEP
const finger = { pointerType: 'touch' }
const loaded = async () => {
  send('move', LEFT + 10, { buttons: 0 })
  await vi.dynamicImportSettled()
  heard.length = 0
}

beforeEach(async () => {
  vi.resetModules()
  const core = await import('@munari/core')
  forward = core.forwardPointer
  slider = document.createElement('input')
  slider.type = 'range'
  slider.value = '50'
  root.append(slider)
  box(slider, LEFT, TOP, RIGHT, BOTTOM)
  for (const side of ['clientWidth', 'clientHeight']) Object.defineProperty(slider, side, { value: RIGHT - LEFT })
  vi.stubGlobal('PointerEvent', class extends PointerEvent {
    override readonly offsetX = this.clientX - LEFT
    override readonly offsetY = this.clientY - TOP
  })
  heard = []
  for (const type of ['pointerup', 'mousedown', 'mouseup', 'input', 'change', 'click']) {
    slider.addEventListener(type, () => heard.push(`${type} ${slider.value}`))
  }
})

afterEach(() => vi.unstubAllGlobals())

describe('a press on a slider', () => {
  it('takes effect when it comes before the slider code has loaded', async () => {
    send('down', at(20), finger)
    send('move', at(70), finger)
    send('up', at(70), finger)
    expect(slider.value).toBe('50')

    await vi.dynamicImportSettled()

    expect(slider.value).toBe('70')
    expect(heard.filter((event) => event.startsWith('change'))).toEqual(['change 70'])
  })

  it('follows a mouse and sends one change between mouseup and click', async () => {
    await loaded()
    send('down', at(20))
    send('move', at(30))
    send('up', at(30))

    expect(heard).toEqual(['mousedown 50', 'input 20', 'input 30', 'pointerup 30', 'mouseup 30', 'change 30', 'click 30'])
  })

  it('leaves the thumb still for a mouse press on it, until the mouse moves', async () => {
    await loaded()
    send('down', at(50) + 6)
    expect(slider.value).toBe('50')

    send('move', at(56))
    expect(Number(slider.value)).toBeCloseTo(56)
  })

  it('brings the thumb to a finger at contact and sends change before the tap', async () => {
    await loaded()
    send('down', at(53), finger)
    send('up', at(53), finger)

    expect(heard).toEqual(['input 53', 'pointerup 53', 'change 53', 'mousedown 53', 'mouseup 53', 'click 53'])
  })

  it('goes on past the slider, and stops at its ends', async () => {
    await loaded()
    send('down', at(50))
    send('move', RIGHT + 60, {}, TOP - 150)
    expect(slider.value).toBe('100')

    send('move', 2, {}, TOP - 150)
    expect(slider.value).toBe('0')
  })

  it('sends no change when the value ends where it began', async () => {
    await loaded()
    send('down', at(50))
    send('move', at(70))
    send('move', at(50))
    send('up', at(50))

    expect(heard.some((event) => event.startsWith('change'))).toBe(false)
  })

  it('sends its change after a cancel, and hears no more moves', async () => {
    await loaded()
    send('down', at(20))
    send('cancel', at(20))
    send('move', at(80))

    expect(slider.value).toBe('20')
    expect(heard.filter((event) => event.startsWith('change'))).toEqual(['change 20'])
  })

  it.each([
    ['pointerdown', 'mouse', '50'],
    ['mousedown', 'mouse', '50'],
    ['pointerdown', 'touch', '20'],
  ])('after a prevented %s from a %s has the value it has on the page', async (type, pointerType, expected) => {
    slider.addEventListener(type, (event) => event.preventDefault())
    await loaded()
    send('down', at(20), { pointerType })

    expect(slider.value).toBe(expected)
  })

  it('keeps the browser from starting its own drag, after every listener has run', async () => {
    let sent: Event | null = null
    let wasPrevented = true
    document.addEventListener('mousedown', (event) => {
      sent = event
      wasPrevented = event.defaultPrevented
    }, { once: true })
    await loaded()
    send('down', at(20))

    expect(wasPrevented).toBe(false)
    expect(sent).toHaveProperty('defaultPrevented', true)
    expect(slider.value).toBe('20')
  })

  it('stays where it is when it is disabled', async () => {
    slider.disabled = true
    await loaded()
    send('down', at(20), finger)

    expect(slider.value).toBe('50')
  })

  it('counts from the right when its text runs right to left', async () => {
    slider.style.direction = 'rtl'
    await loaded()
    send('down', at(20))

    expect(slider.value).toBe('80')
  })

  it('follows a vertical slider down its height', async () => {
    slider.style.writingMode = 'vertical-lr'
    box(slider, LEFT, TOP, LEFT + 40, TOP + RIGHT - LEFT)
    await loaded()
    send('down', LEFT + 20, {}, TOP + THUMB_PX / 2 + 20 * PX_PER_STEP)

    expect(slider.value).toBe('20')
  })
})
