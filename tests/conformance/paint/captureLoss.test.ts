// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRasterizedSource, type RasterImage } from '@munari/core'
import { deferredRaster as deferred, HARNESSES, handCranked, installRasterContext, PAST_THE_GAP_MS } from './captureEngineHarnesses'

describe.each(HARNESSES)('capture restoration on %s', (_name, make) => {
  it('invalidates a lost store and publishes only a fresh read after restoration', async () => {
    const harness = make()
    harness.install()
    const source = harness.engine.createSource('<div>hi</div>', 200, 100)
    await harness.deliver(source)
    const first = source.currentPaint()
    if (!first) throw new Error('The source did not paint before loss')
    const reads: number[] = []
    source.subscribePaint(paint => reads.push(paint.read))
    source.canvas.dispatchEvent(new Event('contextlost'))
    source.repaint()
    await harness.deliver(source)
    expect(source.painted()).toBe(false)
    expect(source.currentPaint()).toBeNull()
    expect(reads).toEqual([])

    const required = source.nextRead()
    source.canvas.dispatchEvent(new Event('contextrestored'))
    await harness.deliver(source)
    expect(reads).toEqual([required])
    expect(source.currentPaint()?.frame.generation).toBe(first.frame.generation + 1)
    source.dispose()
    harness.uninstall()
  })

})

describe('the rasterized engine', () => {
  let time = handCranked()
  let restoreContext = () => {}
  beforeEach(() => {
    time = handCranked()
    restoreContext = installRasterContext()
  })

  const drain = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  }

  const settle = async () => {
    await drain()
    time.pass(PAST_THE_GAP_MS)
    await drain()
  }

  afterEach(() => {
    restoreContext()
    document.body.replaceChildren()
  })

  it('rejects a raster that started before context loss even if it finishes after restoration', async () => {
    let draws = 0
    restoreContext()
    restoreContext = installRasterContext(() => { draws++ })
    const { calls, rasterize } = deferred()
    const source = createRasterizedSource(rasterize, 'test', '<div></div>', 100, 50, {}, time.clock)
    await drain()
    const pending = calls[0]
    if (!pending) throw new Error('The initial capture did not start')
    source.canvas.dispatchEvent(new Event('contextlost'))
    source.canvas.dispatchEvent(new Event('contextrestored'))
    const required = source.nextRead()
    pending.resolve()
    await settle()
    expect(source.currentPaint()).toBeNull()
    expect(draws).toBe(0)
    const replacement = calls[1]
    if (!replacement) throw new Error('The restored store did not recapture')
    replacement.resolve()
    await drain()
    expect(source.currentPaint()?.read).toBe(required)
    expect(draws).toBe(1)
    source.dispose()
  })

  // A rasterizer that makes an image per capture frees it in `release`. An image
  // the source never hands back stays in memory, and one handed back before its
  // draw leaves the store blank.
  it('hands each returned image back once: drawn, dropped, failed or disposed', async () => {
    const steps: string[] = []
    let drawFails = false
    restoreContext()
    restoreContext = installRasterContext(() => {
      if (drawFails) throw new Error('draw failed')
      steps.push('draw')
    })
    const { calls, rasterize } = deferred()
    const returned: RasterImage[] = []
    const releasing = Object.assign(async () => {
      const image = await rasterize()
      returned.push(image)
      return image
    }, { release: (image: RasterImage) => { steps.push(`release ${returned.indexOf(image)}`) } })
    const source = createRasterizedSource(releasing, 'test', '<div></div>', 100, 50, { onError: () => {} }, time.clock)
    const finish = async (index: number) => {
      calls[index]?.resolve()
      await settle()
    }
    await drain()
    await finish(0)
    expect(steps).toEqual(['draw', 'release 0'])

    source.repaint()
    await settle()
    source.canvas.dispatchEvent(new Event('contextlost'))
    source.canvas.dispatchEvent(new Event('contextrestored'))
    await finish(1)
    expect(steps).toEqual(['draw', 'release 0', 'release 1'])

    drawFails = true
    await finish(2)
    expect(source.painted()).toBe(false)
    expect(steps).toEqual(['draw', 'release 0', 'release 1', 'release 2'])

    source.repaint()
    await settle()
    calls[3]?.reject(new Error('no image'))
    await settle()
    source.repaint()
    await settle()
    source.dispose()
    await finish(4)
    expect(calls).toHaveLength(5)
    expect(steps).toEqual(['draw', 'release 0', 'release 1', 'release 2', 'release 3'])
  })

  it('starts a pending immediate capture as soon as the store returns', async () => {
    const { calls, rasterize } = deferred()
    const source = createRasterizedSource(rasterize, 'test', '<div></div>', 100, 50, {}, time.clock)
    await drain()
    const initial = calls[0]
    if (!initial) throw new Error('The initial capture did not start')
    initial.resolve()
    await drain()
    source.canvas.dispatchEvent(new Event('contextlost'))
    const required = source.nextRead()
    source.repaint({ immediate: true })
    await drain()
    expect(source.nextRead()).toBe(required)
    source.canvas.dispatchEvent(new Event('contextrestored'))
    await drain()
    const recovered = calls[1]
    if (!recovered) throw new Error('The restored store did not honor the pending request')
    recovered.resolve()
    await drain()
    expect(source.currentPaint()?.read).toBe(required)
    source.dispose()
  })
})
