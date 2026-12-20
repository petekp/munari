// @vitest-environment happy-dom
//
// The pad: room in the store for ink a root paints outside its box, such as
// an outline or a shadow, over both capture engines. These tests read the
// ledger and the parking. Whether the pad's pixels hold that ink is the
// browser gate's subject (gate:handoff-fidelity).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    vi.unstubAllGlobals()
  })

  it('pads a store cut at the device scale by whole device px, so its canvas snaps to it and the replay lands the box on its texels at the device scale', async () => {
    vi.stubGlobal('devicePixelRatio', 1.25)
    const source = createDomTextureSource('<div></div>', 102, 62, { scale: 1.25 })
    source.setPad(2)
    await harness.deliver(source)
    expect([source.canvas.width, source.canvas.height]).toEqual([140, 90])
    expect(source.paintPlacement()).toMatchObject({ origin: [6, 6], pitch: [1.25, 1.25] })
    source.dispose()
  })

  it('lands a padded box whose device size is a rounding tie at the device scale, as Chrome snaps the exact tie', async () => {
    vi.stubGlobal('devicePixelRatio', 1.75)
    const source = createDomTextureSource('<div></div>', 250, 62, { scale: 1.75 })
    source.setPad(2)
    await harness.deliver(source)
    expect([source.canvas.width, source.canvas.height]).toEqual([450, 121])
    expect(source.paintPlacement()).toMatchObject({ origin: [6, 6], pitch: [1.75, 1.75] })
    source.dispose()
  })

  it('grows the store by whole texels, one clear past the ink, and leaves the box where the unpadded host stood', async () => {
    const source = createDomTextureSource('<div></div>', 400, 200, { scale: 1.5 })
    await harness.deliver(source)
    const style = source.host.style
    expect(source.currentPaint()).toMatchObject({ storeSize: [600, 300], boxStore: [600, 300] })
    expect([style.width, style.height, style.transformOrigin]).toEqual(['400px', '200px', '0px 0px'])

    source.setPad(3)
    await harness.deliver(source)
    const pad = 6 / 1.5
    expect([source.canvas.width, source.canvas.height]).toEqual([612, 312])
    expect(source.currentPaint()).toMatchObject({ paintedSize: [400, 200], storeSize: [612, 312], boxStore: [600, 300] })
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

  it('pads by whole CSS px where that is a whole texel count, so a layout that snaps to CSS px keeps the box on its texels', async () => {
    const source = createDomTextureSource('<div></div>', 400, 200, { scale: 2 })
    source.setPad(3)
    await harness.deliver(source)
    expect(source.currentPaint()).toMatchObject({ storeSize: [816, 416], boxStore: [800, 400] })
    const frame = source.element.parentElement
    expect([frame?.style.paddingLeft, frame?.style.paddingTop]).toEqual(['4px', '4px'])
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

  it('carries the painted raster texel for texel, with its pad around it', async () => {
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
      expect([source.canvas.width, source.canvas.height]).toEqual([412, 212])
      expect(draws.filter((args) => args.length === 5).at(-1)?.slice(1)).toEqual([3, 3, 406, 206])
      expect(source.paintPlacement()).toMatchObject({ origin: [6, 6], pitch: [1, 1] })
      source.dispose()
    } finally {
      restore()
      harness.uninstall()
    }
  })

  it('lands a raster finished after a resize at its own size, and says where its box lies', async () => {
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
      image.width = 410
      image.height = 210
      finish(image)
      await settle()
      expect(source.boxStore()[0]).toBeGreaterThan(400)
      expect(draws.filter((args) => args.length === 4).at(-1)).toEqual([0, 0, 410, 210])
      expect(source.paintPlacement()).toMatchObject({ origin: [5, 5], pitch: [1, 1] })
      source.dispose()
    } finally {
      restore()
    }
  })
})
