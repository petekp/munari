// @vitest-environment happy-dom
//
// The pad: room in the store for ink a root paints outside its box, such as
// an outline or a shadow, over both capture engines. These tests read the
// ledger and the parking. Whether the pad's pixels hold that ink is the
// browser gate's subject (gate:handoff-fidelity).

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDomTextureSource, createRasterizedSource, setCaptureEngine } from '@munari/core'
import { HARNESSES, PAST_THE_GAP_MS, handCranked, installRasterContext, type EngineHarness } from './captureEngineHarnesses'

describe.each(HARNESSES)('the capture pad — %s', (_name, make) => {
  let harness: EngineHarness

  beforeEach(() => {
    harness = make()
    harness.install()
    setCaptureEngine(harness.engine)
  })
  afterEach(() => {
    setCaptureEngine(null)
    harness.uninstall()
    document.body.replaceChildren()
  })

  it('grows the store by whole texels and leaves the box where the unpadded host stood', async () => {
    const source = createDomTextureSource('<div></div>', 400, 200, { scale: 1.5 })
    await harness.deliver(source)
    const style = source.host.style
    expect(source.currentPaint()).toMatchObject({ storeSize: [600, 300], boxStore: [600, 300] })
    expect([style.width, style.height, style.transformOrigin]).toEqual(['400px', '200px', '0px 0px'])

    source.setPad(3)
    await harness.deliver(source)
    const pad = 5 / 1.5
    expect([source.canvas.width, source.canvas.height]).toEqual([610, 310])
    expect(source.currentPaint()).toMatchObject({ paintedSize: [400, 200], storeSize: [610, 310], boxStore: [600, 300] })
    expect(Number.parseFloat(style.width)).toBeCloseTo(400 + 2 * pad)
    expect(Number.parseFloat(style.height)).toBeCloseTo(200 + 2 * pad)
    expect(Number.parseFloat(style.marginLeft)).toBeCloseTo(-pad)
    expect(Number.parseFloat(style.marginTop)).toBeCloseTo(-pad)
    expect(style.transformOrigin.split(' ').map(Number.parseFloat)).toEqual([pad, pad])
    const frame = source.element.parentElement
    expect(frame?.parentElement).toBe(source.host)
    expect(Number.parseFloat(frame?.style.paddingLeft ?? '')).toBeCloseTo(pad)
    expect(Number.parseFloat(frame?.style.paddingTop ?? '')).toBeCloseTo(pad)
    expect([frame?.style.display, frame?.style.boxSizing, frame?.style.height]).toEqual(['flow-root', 'border-box', '100%'])

    source.setSize(300, 100)
    await harness.deliver(source)
    expect(source.currentPaint()).toMatchObject({ paintedSize: [300, 100], boxStore: [450, 150] })
    expect(Number.parseFloat(style.width)).toBeCloseTo(300 + 2 * pad)

    source.setPad(0)
    await harness.deliver(source)
    expect(source.currentPaint()).toMatchObject({ storeSize: [450, 150], boxStore: [450, 150] })
    expect([style.width, style.transformOrigin]).toEqual(['300px', '0px 0px'])
    source.dispose()
  })

  it('names the new box inside a re-cut, before the paint that fills it', async () => {
    const source = createDomTextureSource('<div></div>', 400, 200, { scale: 1.5 })
    source.setPad(3)
    await harness.deliver(source)
    const seen: (readonly [number, number] | undefined)[][] = []
    source.subscribeRecut(() => seen.push([source.boxStore(), source.currentPaint()?.boxStore]))
    source.setRasterScale(2, 2)
    expect(seen).toEqual([[[800, 400], [600, 300]]])
    source.dispose()
  })
})

describe('a re-cut that moves the pad', () => {
  afterEach(() => {
    setCaptureEngine(null)
    document.body.replaceChildren()
  })

  it('carries the painted box onto the new box, with its pad around it', async () => {
    const make = HARNESSES.find(([name]) => name === 'rasterized')?.[1]
    if (!make) throw new Error('No rasterized harness')
    const harness = make()
    harness.install()
    const draws: unknown[][] = []
    const restore = installRasterContext((...args: unknown[]) => { draws.push(args) })
    setCaptureEngine(harness.engine)
    try {
      const source = createDomTextureSource('<div></div>', 400, 200, { scale: 1 })
      source.setPad(2)
      await harness.deliver(source)
      source.setPad(5)
      expect([source.canvas.width, source.canvas.height]).toEqual([410, 210])
      expect(draws.at(-1)?.slice(1)).toEqual([3, 3, 404, 204])
      source.dispose()
    } finally {
      restore()
      harness.uninstall()
    }
  })

  it('draws a raster finished after a resize with its box on the new box', async () => {
    const time = handCranked()
    const draws: number[][] = []
    const restore = installRasterContext((...args: unknown[]) => { draws.push(args.slice(1).map(Number)) })
    const finishes: ((image: HTMLCanvasElement) => void)[] = []
    const settle = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
      time.pass(PAST_THE_GAP_MS)
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }
    try {
      const rasterize = () => new Promise<HTMLCanvasElement>((resolve) => { finishes.push(resolve) })
      const source = createRasterizedSource(rasterize, 'snapdom', '<div></div>', 400, 200, { scale: 1 }, time.clock)
      source.setPad(4)
      await settle()
      const finish = finishes.at(0)
      if (!finish) throw new Error('The source asked for no raster')
      source.setSize(600, 200)
      const image = document.createElement('canvas')
      image.width = 408
      image.height = 208
      finish(image)
      await settle()
      const [x, y, w, h] = draws.at(-1) ?? []
      if (x === undefined || y === undefined || w === undefined || h === undefined) throw new Error('The raster was not drawn')
      const [bw, bh] = source.boxStore()
      const along = (at: number, size: number, edge: number, of: number) => at + (edge / of) * size
      expect(along(x, w, 4, 408)).toBeCloseTo((source.canvas.width - bw) / 2)
      expect(along(x, w, 404, 408)).toBeCloseTo((source.canvas.width + bw) / 2)
      expect(along(y, h, 4, 208)).toBeCloseTo((source.canvas.height - bh) / 2)
      expect(along(y, h, 204, 208)).toBeCloseTo((source.canvas.height + bh) / 2)
      expect(bw).toBeGreaterThan(400)
      source.dispose()
    } finally {
      restore()
    }
  })
})
