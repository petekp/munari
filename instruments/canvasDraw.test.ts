// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installCanvasDrawClock } from './canvasDraw.mjs'

const fakeCanvas = () => document.createElement('canvas')

class FakeWebGL2Context {
  constructor(readonly canvas: HTMLCanvasElement) {}
  drawArrays() {}
  drawElements() {}
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the canvas draw clock', () => {
  beforeEach(() => {
    vi.stubGlobal('WebGL2RenderingContext', FakeWebGL2Context)
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0))
    installCanvasDrawClock()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('resolves once the asked canvas draws after the wait starts', async () => {
    const canvas = fakeCanvas()
    const context = new FakeWebGL2Context(canvas)
    let resolved = false
    const waiting = globalThis.__canvasDrawn.after(performance.now(), canvas).then(() => { resolved = true })
    await nextTask()
    await nextTask()
    expect(resolved).toBe(false)
    context.drawElements()
    await waiting
    expect(resolved).toBe(true)
  })

  it('ignores a draw on another canvas and a draw before the wait', async () => {
    const asked = fakeCanvas()
    new FakeWebGL2Context(asked).drawArrays()
    await nextTask()
    const since = performance.now()
    const other = new FakeWebGL2Context(fakeCanvas())
    const waiting = globalThis.__canvasDrawn.after(since, asked, 5)
    other.drawArrays()
    await expect(waiting).rejects.toThrow('no canvas drew a frame in 5 animation frames')
  })

  it('counts any canvas when none is named', async () => {
    const waiting = globalThis.__canvasDrawn.after(performance.now(), null, 5)
    await nextTask()
    new FakeWebGL2Context(fakeCanvas()).drawArrays()
    await expect(waiting).resolves.toBeUndefined()
  })
})
