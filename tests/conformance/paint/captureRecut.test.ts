// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDomTextureSource, createRasterizedSource, setCaptureEngine } from '@munari/core'
import { HARNESSES, PAST_THE_GAP_MS, handCranked, installRasterContext, type EngineHarness } from './captureEngineHarnesses'

describe.each(HARNESSES)('store re-cuts — %s', (_name, make) => {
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

  it('places a paint whose canvas snaps to its store at the device scale, as probe:native-pitch measured Chrome replay it, and maps the box onto the texels cut for it', async () => {
    vi.stubGlobal('devicePixelRatio', 1.25)
    const source = createDomTextureSource('<div></div>', 110, 62, { scale: 1.25 })
    await harness.deliver(source)
    expect([source.canvas.width, source.canvas.height]).toEqual([138, 78])
    expect(source.paintPlacement()).toMatchObject({ origin: [0, 0], pitch: [1.25, 1.25] })
    expect(source.paintPlacement().footprint).toEqual([138 / 110, 78 / 62])
    source.dispose()
  })

  it('tells each re-cut subscriber in the same call, once the store holds its new size', async () => {
    const source = createDomTextureSource('<div></div>', 200, 100)
    await harness.deliver(source)
    const seen: number[][] = []
    const stop = source.subscribeRecut(() => seen.push([source.canvas.width, source.canvas.height, ...source.rasterScale()]))
    source.setRasterScale(2, 1.5)
    expect(seen).toEqual([[400, 150, 2, 1.5]])
    stop()
    source.setRasterScale(1, 1)
    expect(seen).toHaveLength(1)
    source.dispose()
  })
})

it('starts the replacement of an immediate capture that a pad change discarded without waiting out the gap', async () => {
  const time = handCranked()
  const restore = installRasterContext()
  const finishes: ((image: HTMLCanvasElement) => void)[] = []
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }
  const image = () => Object.assign(document.createElement('canvas'), { width: 400, height: 200 })
  try {
    const rasterize = () => new Promise<HTMLCanvasElement>((resolve) => { finishes.push(resolve) })
    const source = createRasterizedSource(rasterize, 'snapdom', '<div></div>', 400, 200, { scale: 1 }, time.clock)
    await flush()
    time.pass(PAST_THE_GAP_MS)
    await flush()
    finishes.at(-1)?.(image())
    await flush()
    time.pass(PAST_THE_GAP_MS)
    await flush()
    const settled = finishes.length
    source.repaint({ immediate: true })
    await flush()
    expect(finishes).toHaveLength(settled + 1)
    source.setPad(3)
    finishes.at(-1)?.(image())
    await flush()
    expect(finishes).toHaveLength(settled + 2)
    source.dispose()
  } finally {
    restore()
  }
})

it('carries a paint out of a store the band held at the pitch of a fresh paint of the exact store', async () => {
  const make = HARNESSES.find(([name]) => name === 'rasterized')?.[1]
  if (!make) throw new Error('No rasterized harness')
  const harness = make()
  harness.install()
  const draws: unknown[][] = []
  const restore = installRasterContext((...args: unknown[]) => { draws.push(args) })
  setCaptureEngine(harness.engine)
  try {
    const source = createDomTextureSource('<div></div>', 400, 200, { scale: 2 })
    await harness.deliver(source)
    source.setSize(450, 200)
    source.setSize(500, 200)
    await harness.deliver(source)
    expect([source.canvas.width, source.canvas.height]).toEqual([900, 400])
    expect(source.paintPlacement()).toMatchObject({ origin: [0, 0], pitch: [1.8, 2] })
    source.resettle()
    expect([source.canvas.width, source.canvas.height]).toEqual([1000, 400])
    expect(draws.filter((args) => args.length === 5).at(-1)?.slice(1)).toEqual([0, 0, 1000, 400])
    expect(source.paintPlacement()).toMatchObject({ origin: [0, 0], pitch: [2, 2] })
    source.dispose()
  } finally {
    setCaptureEngine(null)
    restore()
    harness.uninstall()
    document.body.replaceChildren()
  }
})

it('lands a raster finished after the band held its store at the held store’s pitch', async () => {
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
    const source = createRasterizedSource(rasterize, 'snapdom', '<div></div>', 400, 200, { scale: 2 }, time.clock)
    await settle()
    const finish = finishes.at(0)
    if (!finish) throw new Error('The source asked for no raster')
    source.setSize(450, 200)
    source.setSize(500, 200)
    expect([source.canvas.width, source.canvas.height]).toEqual([900, 400])
    finish(Object.assign(document.createElement('canvas'), { width: 800, height: 400 }))
    await settle()
    expect(draws.filter((args) => args.length === 4).at(0)).toEqual([0, 0, 720, 400])
    expect(source.paintPlacement()).toMatchObject({ origin: [0, 0], pitch: [1.8, 2] })
    source.dispose()
  } finally {
    restore()
  }
})
