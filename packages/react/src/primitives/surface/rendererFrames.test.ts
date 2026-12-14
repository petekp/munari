import { describe, expect, it, vi } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
// @ts-expect-error -- three ships no types for Animation, the loop takeRendererFrames takes over
import Animation from 'three/src/renderers/common/Animation.js'
import { takeRendererFrames } from './rendererFrames'

function rendererWithLoop({ initialized = true } = {}) {
  const page = { requestAnimationFrame: vi.fn(() => 7), cancelAnimationFrame: vi.fn() }
  const nodeFrame = { frameId: 0, update: vi.fn(() => { nodeFrame.frameId += 1 }) }
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    _initialized: initialized,
    _inspector: { isRunning: false, begin() {}, finish() {} },
  })
  const animation = new Animation(renderer, { nodeFrame }, { autoReset: false })
  animation.setContext(page)
  animation.start()
  Object.assign(renderer, { _animation: animation })
  page.requestAnimationFrame.mockClear()
  nodeFrame.update.mockClear()
  return { renderer, animation, page, nodeFrame }
}

describe('takeRendererFrames', () => {
  it('advances the node frame once per step and asks the page for no frames', () => {
    const { renderer, page, nodeFrame } = rendererWithLoop()
    const frames = takeRendererFrames(renderer)
    const atTake = nodeFrame.frameId
    frames.step()
    frames.step()
    frames.step()
    expect(nodeFrame.frameId - atTake).toBe(3)
    expect(page.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('gives the loop back its page context, stopped, on release', () => {
    const { renderer, animation, page, nodeFrame } = rendererWithLoop()
    const frames = takeRendererFrames(renderer)
    frames.release()
    const atRelease = nodeFrame.frameId
    frames.step()
    expect(animation.getContext()).toBe(page)
    expect(page.requestAnimationFrame).not.toHaveBeenCalled()
    expect(nodeFrame.frameId).toBe(atRelease)
  })

  it('refuses a renderer that has not initialized', () => {
    const { renderer } = rendererWithLoop({ initialized: false })
    expect(() => takeRendererFrames(renderer)).toThrow(/init/)
  })

  it('refuses a second take until the first is released', () => {
    const { renderer, nodeFrame } = rendererWithLoop()
    const first = takeRendererFrames(renderer)
    expect(() => takeRendererFrames(renderer)).toThrow(/already taken/)
    first.release()
    first.release()
    const second = takeRendererFrames(renderer)
    const atTake = nodeFrame.frameId
    second.step()
    expect(nodeFrame.frameId - atTake).toBe(1)
  })

  it("leaves a renderer without three r186's loop running on its own", () => {
    const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), { _initialized: true })
    const frames = takeRendererFrames(renderer)
    expect(() => {
      frames.step()
      frames.release()
    }).not.toThrow()
  })
})
