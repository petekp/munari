// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDomTextureSource, setCaptureEngine } from '@munari/core'
import { HARNESSES, type EngineHarness } from './captureEngineHarnesses'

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
