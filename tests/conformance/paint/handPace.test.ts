// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRasterizedSource } from '@munari/core'
import { deferredRaster, handCranked, installRasterContext, PAST_THE_GAP_MS } from './captureEngineHarnesses'

const HELD = 1

describe('the pace of a drag on a rasterized source', () => {
  let time = handCranked()
  let restoreContext = () => {}
  beforeEach(() => {
    time = handCranked()
    restoreContext = installRasterContext()
  })
  afterEach(() => {
    restoreContext()
    document.body.replaceChildren()
  })

  const drain = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  }
  const send = (target: EventTarget, type: string, buttons: number) => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, buttons }))
  }
  const pressed = async (options: { live?: boolean } = {}) => {
    const { calls, rasterize } = deferredRaster()
    const source = createRasterizedSource(rasterize, 'test', '<div></div>', 100, 50, options, time.clock)
    await drain()
    calls[0]?.resolve()
    await drain()
    time.pass(PAST_THE_GAP_MS)
    send(source.element, 'pointerdown', HELD)
    await drain()
    expect(calls).toHaveLength(2)
    return { calls, source }
  }

  it.each([
    { cost: 5, rest: 0 },
    { cost: 20, rest: 48 },
    { cost: 55, rest: 150 },
  ])('rests $rest ms after a $cost ms capture', async ({ cost, rest }) => {
    const { calls, source } = await pressed()
    send(document, 'pointermove', HELD)
    source.element.setAttribute('data-value', '40')
    await drain()
    time.pass(cost)
    calls[1]?.resolve()
    await drain()

    if (rest > 0) {
      expect(calls).toHaveLength(2)
      expect(time.pending()).toBe(rest)
      time.pass(rest)
      await drain()
    }
    expect(calls).toHaveLength(3)
    source.dispose()
  })

  it('captures where the drag let go after the same rest as during it', async () => {
    const { calls, source } = await pressed()
    time.pass(20)
    calls[1]?.resolve()
    await drain()

    send(document, 'pointerup', 0)
    source.element.setAttribute('data-value', '41')
    await drain()
    expect(time.pending()).toBe(48)
    time.pass(48)
    await drain()
    expect(calls).toHaveLength(3)
    source.dispose()
  })

  it('leaves live content its period while a held pointer is still', async () => {
    const { calls, source } = await pressed({ live: true })
    time.pass(5)
    calls[1]?.resolve()
    await drain()
    time.pass(155)
    source.element.setAttribute('data-value', '1')
    await drain()
    expect(calls).toHaveLength(2)
    expect(time.pending()).toBe(90)
    source.dispose()
  })
})
