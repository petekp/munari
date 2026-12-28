// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDomTextureSource,
  createNativePointerRig,
  forwardPointer,
  nativeRideStyle,
  setCaptureEngine,
  trackPointerPlace,
  type DomTextureSource,
} from '@munari/core'
import { pointerSample, realPointer } from '../pointer/forwardFixture'
import { HARNESSES, type EngineHarness } from './captureEngineHarnesses'

function parkedHost(name: string) {
  const make = HARNESSES.find(([harnessName]) => harnessName === name)?.[1]
  if (!make) throw new Error(`No capture engine harness is named ${name}`)
  const harness: EngineHarness = make()
  harness.install()
  setCaptureEngine(harness.engine)
  const source: DomTextureSource = createDomTextureSource('<div></div>', 320, 180)
  return { harness, source }
}

function paint(card: DomTextureSource) {
  card.setHostPainted(true)
}

function ride(card: DomTextureSource) {
  createNativePointerRig(card.host, card.element, document.createElement('canvas')).ride(nativeRideStyle('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)', 5))
}

function openPicker(card: DomTextureSource) {
  const select = document.createElement('select')
  card.element.append(select)
  for (const element of [card.element, select]) element.getBoundingClientRect = () => new DOMRect(0, 0, 320, 180)
  const matches = select.matches.bind(select)
  let isOpen = false
  vi.spyOn(select, 'matches').mockImplementation((selector: string) => (selector === ':open' ? isOpen : matches(selector)))
  select.showPicker = () => { isOpen = true }
  const stop = trackPointerPlace()
  realPointer('pointerdown', { at: 0, clientX: 160, clientY: 90 })
  forwardPointer(card.element, 0.5, 0.5, 'down', pointerSample({ buttons: 1 }))
  stop()
  expect(isOpen).toBe(true)
}

describe('where a parked host rests', () => {
  let opened: { harness: EngineHarness; source: DomTextureSource } | undefined

  afterEach(() => {
    opened?.source.dispose()
    setCaptureEngine(null)
    opened?.harness.uninstall()
    opened = undefined
    document.body.replaceChildren()
  })

  it('an html-in-canvas host rests at the left edge of the viewport', async () => {
    opened = parkedHost('html-in-canvas')
    await opened.harness.deliver(opened.source)
    expect(opened.source.host.style.left).toBe('0px')
  })

  it('a snapDOM host rests wholly left of the viewport', async () => {
    opened = parkedHost('rasterized')
    await opened.harness.deliver(opened.source)
    expect(Number.parseFloat(opened.source.host.style.left) + 320).toBeLessThanOrEqual(0)
  })

  it.each([
    ['is painted', paint],
    ['is ridden', ride],
    ['stands for a picker', openPicker],
  ])('a host around a card that %s is shut again when the card is disposed', (_, hold) => {
    opened = parkedHost('html-in-canvas')
    const around = opened.source.host.style
    const card = createDomTextureSource('<div></div>', 320, 180)
    opened.source.element.append(card.host)
    expect(around.backfaceVisibility).toBe('hidden')

    hold(card)
    expect(around.backfaceVisibility).toBe('visible')

    card.dispose()
    expect(around.backfaceVisibility).toBe('hidden')
  })
})
