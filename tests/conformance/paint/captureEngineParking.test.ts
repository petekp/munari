// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { createDomTextureSource, setCaptureEngine, type DomTextureSource } from '@munari/core'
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
})
