// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRasterizedSource } from '@munari/core'
import { deferredRaster as deferred, handCranked, installRasterContext, PAST_THE_GAP_MS } from './captureEngineHarnesses'

describe('a rasterized source whose content is swapped for its copy', () => {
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
  const settle = async () => {
    await drain()
    time.pass(PAST_THE_GAP_MS)
    await drain()
  }

  it('takes no capture for a swap that looks the same, but answers the change made before it', async () => {
    const { calls, rasterize } = deferred()
    const source = createRasterizedSource(rasterize, 'test', '<div><p>hi</p></div>', 100, 50, {}, time.clock)
    await drain()
    calls[0]?.resolve()
    await drain()
    time.pass(PAST_THE_GAP_MS)
    const swap = (looksSame: boolean) => {
      source.element.dispatchEvent(new Event('keydown', { bubbles: true }))
      return source.swapContent(() => {
        source.element.replaceChildren(document.createElement('p'))
        source.element.inert = true
        return looksSame
      })
    }

    expect(swap(true)).toBe(true)
    await settle()
    expect(calls).toHaveLength(1)

    expect(swap(false)).toBe(false)
    await settle()
    expect(calls).toHaveLength(2)
    calls[1]?.resolve()
    await settle()

    source.element.dispatchEvent(new Event('keydown', { bubbles: true }))
    source.element.append(document.createElement('span'))
    expect(source.swapContent(() => true)).toBe(true)
    await settle()
    expect(calls).toHaveLength(3)
    source.dispose()
  })

  it('reports a picture that misses a change nobody asked a capture for', async () => {
    const { calls, rasterize } = deferred()
    const source = createRasterizedSource(rasterize, 'test', '<div><p>hi</p></div>', 100, 50, {}, time.clock)
    await drain()
    calls[0]?.resolve()
    await drain()
    time.pass(PAST_THE_GAP_MS)

    source.element.append(document.createElement('span'))
    expect(source.swapContent(() => true)).toBe(false)
    source.repaint()
    await settle()
    expect(calls).toHaveLength(2)
    calls[1]?.resolve()
    await settle()
    expect(source.swapContent(() => true)).toBe(true)
    source.dispose()
  })
})
