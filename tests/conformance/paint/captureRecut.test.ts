// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
