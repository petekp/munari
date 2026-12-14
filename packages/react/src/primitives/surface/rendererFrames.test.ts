import { describe, expect, it, vi } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
// @ts-expect-error -- three ships no types for Animation, the loop takeRendererFrames takes over
import Animation from 'three/src/renderers/common/Animation.js'
import { takeRendererFrames, type RendererFrames } from './rendererFrames'

function rendererWithLoop({ initialized = true, presenting = false } = {}) {
  const page = { requestAnimationFrame: vi.fn(() => 7), cancelAnimationFrame: vi.fn() }
  const nodeFrame = { frameId: 0, update: vi.fn(() => { nodeFrame.frameId += 1 }) }
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    _initialized: initialized,
    _inspector: { isRunning: false, begin() {}, finish() {} },
    xr: { isPresenting: presenting },
  })
  const animation = new Animation(renderer, { nodeFrame }, { autoReset: false })
  animation.setContext(page)
  animation.start()
  Object.assign(renderer, { _animation: animation })
  page.requestAnimationFrame.mockClear()
  nodeFrame.update.mockClear()
  return { renderer, animation, page, nodeFrame }
}

function take(renderer: WebGPURenderer): RendererFrames {
  const frames = takeRendererFrames(renderer)
  if (!frames) throw new Error("expected a renderer with three r186's loop")
  return frames
}

describe('takeRendererFrames', () => {
  it('advances the node frame once per step and asks the page for no frames', () => {
    const { renderer, page, nodeFrame } = rendererWithLoop()
    const frames = take(renderer)
    const atTake = nodeFrame.frameId
    frames.step()
    frames.step()
    frames.step()
    expect(nodeFrame.frameId - atTake).toBe(3)
    expect(page.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it("restarts three's loop on the page on release, and later steps do nothing", () => {
    const { renderer, animation, page, nodeFrame } = rendererWithLoop()
    const frames = take(renderer)
    frames.release()
    expect(animation.getContext()).toBe(page)
    expect(page.requestAnimationFrame).toHaveBeenCalledTimes(1)
    const atRelease = nodeFrame.frameId
    frames.step()
    expect(nodeFrame.frameId).toBe(atRelease)
  })

  it('refuses a renderer that has not initialized', () => {
    const { renderer } = rendererWithLoop({ initialized: false })
    expect(() => takeRendererFrames(renderer)).toThrow(/init/)
  })

  it('refuses a renderer a WebXR session is drawing', () => {
    const { renderer } = rendererWithLoop({ presenting: true })
    expect(() => takeRendererFrames(renderer)).toThrow(/WebXR/)
  })

  it('refuses a second take until the first is released', () => {
    const { renderer, nodeFrame } = rendererWithLoop()
    const first = take(renderer)
    expect(() => takeRendererFrames(renderer)).toThrow(/already taken/)
    first.release()
    first.release()
    const second = take(renderer)
    const atTake = nodeFrame.frameId
    second.step()
    expect(nodeFrame.frameId - atTake).toBe(1)
  })

  it('refuses a take by a second copy of the module', async () => {
    const { renderer } = rendererWithLoop()
    take(renderer)
    vi.resetModules()
    const copy = await import('./rendererFrames')
    expect(() => copy.takeRendererFrames(renderer)).toThrow(/already taken/)
  })

  it('runs on the page again when a WebXR session released during the take ends', () => {
    const { renderer, animation, page } = rendererWithLoop()
    const frames = take(renderer)
    const session = { requestAnimationFrame: vi.fn(() => 3), cancelAnimationFrame: vi.fn() }
    const saved = animation.getContext()
    animation.stop()
    animation.setContext(session)
    animation.start()
    frames.release()
    animation.stop()
    animation.setContext(saved)
    animation.start()
    expect(page.requestAnimationFrame).toHaveBeenCalledTimes(1)
  })

  it('gives the page context back when the first step throws', () => {
    const { renderer, animation, page } = rendererWithLoop()
    animation.setAnimationLoop(() => {
      throw new Error('loop failed')
    })
    expect(() => takeRendererFrames(renderer)).toThrow('loop failed')
    expect(animation.getContext()).toBe(page)
  })

  it("returns null for a renderer without three r186's loop", () => {
    const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), { _initialized: true })
    expect(takeRendererFrames(renderer)).toBeNull()
  })
})
