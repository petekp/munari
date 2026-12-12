// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDomTextureSource, domTextureSourceOf, setCaptureEngine } from '@munari/core'
import { HARNESSES, type EngineHarness } from './captureEngineHarnesses'

describe.each(HARNESSES)('domTextureSourceOf — %s', (_name, make) => {
  let harness: EngineHarness

  beforeEach(() => {
    harness = make()
    harness.install()
    setCaptureEngine(harness.engine)
  })
  afterEach(() => {
    vi.useRealTimers()
    setCaptureEngine(null)
    harness.uninstall()
    document.body.replaceChildren()
  })

  it('names the source that paints into a canvas, and none for a canvas no source owns', async () => {
    const source = createDomTextureSource('<div>one</div>', 200, 100)
    const other = createDomTextureSource('<div>two</div>', 120, 80)
    await harness.deliver(source)
    await harness.deliver(other)
    expect(domTextureSourceOf(source.canvas)).toBe(source)
    expect(domTextureSourceOf(other.canvas)).toBe(other)
    expect(domTextureSourceOf(document.createElement('canvas'))).toBeNull()
    source.dispose()
    other.dispose()
  })
})
