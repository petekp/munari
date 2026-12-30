// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest'
import { createRasterizedSource } from '@munari/core'
import { deferredRaster, handCranked, installRasterContext, PAST_THE_GAP_MS } from './captureEngineHarnesses'

it('starts no capture before the next frame, whether it is due at once or its gap has passed', async () => {
  onTestFinished(installRasterContext())
  const time = handCranked()
  const frames = new Set<() => void>()
  const drain = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  }
  const nextFrame = async () => {
    for (const run of [...frames]) {
      frames.delete(run)
      run()
    }
    await drain()
  }
  const afterFrame = (run: () => void) => {
    const frame = () => run()
    frames.add(frame)
    return () => { frames.delete(frame) }
  }
  const { calls, rasterize } = deferredRaster()
  const source = createRasterizedSource(rasterize, 'test', '<div></div>', 100, 50, {}, { ...time.clock, afterFrame })
  await drain()
  expect(calls).toHaveLength(0)
  await nextFrame()
  expect(calls).toHaveLength(1)

  source.repaint()
  calls[0]?.resolve()
  await drain()
  time.pass(PAST_THE_GAP_MS)
  await drain()
  expect(calls).toHaveLength(1)
  await nextFrame()
  expect(calls).toHaveLength(2)

  calls[1]?.resolve()
  await drain()
  source.repaint({ immediate: true })
  await drain()
  expect(calls).toHaveLength(2)
  source.dispose()
  await nextFrame()
  expect(calls).toHaveLength(2)
})
