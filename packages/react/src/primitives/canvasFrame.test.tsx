// @vitest-environment happy-dom
import { act, createElement as h } from 'react'
import { _roots, createRoot, unmountComponentAtNode, type ReconcilerRoot } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCanvasFrame } from './canvasFrame'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const REFRESH_MS = 16

interface Fence {
  readonly at: number
}

class SlowGl {
  readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117
  readonly SYNC_STATUS = 0x9114
  readonly SIGNALED = 0x9119
  readonly UNSIGNALED = 0x9118
  readonly fences: Fence[] = []
  constructor(public latencyMs: number) {}
  fenceSync(): Fence {
    const fence = { at: performance.now() }
    this.fences.push(fence)
    return fence
  }
  flush() {}
  isContextLost() {
    return false
  }
  getSyncParameter(fence: Fence) {
    return this.finished(fence) ? this.SIGNALED : this.UNSIGNALED
  }
  deleteSync() {}
  finished(fence: Fence) {
    return performance.now() - fence.at >= this.latencyMs
  }
  unfinished() {
    return this.fences.filter((fence) => !this.finished(fence)).length
  }
}

class CountingRenderer extends WebGPURenderer {
  draws = 0
  mostUnfinishedAtDraw = 0
  slowGl: SlowGl | null = null
  override render() {
    this.draws++
    this.mostUnfinishedAtDraw = Math.max(this.mostUnfinishedAtDraw, this.slowGl?.unfinished() ?? 0)
  }
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

const canvases: HTMLCanvasElement[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  vi.stubGlobal('WebGL2RenderingContext', SlowGl)
})

afterEach(async () => {
  for (const canvas of canvases) _roots.get(canvas)?.store.getState().setFrameloop('never')
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
  for (const canvas of canvases.splice(0)) await act(async () => unmountComponentAtNode(canvas))
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function Animated() {
  useCanvasFrame(() => {})
  return null
}

async function webglCanvas(latencyMs: number): Promise<{ renderer: CountingRenderer; gl: SlowGl; root: ReconcilerRoot<HTMLCanvasElement> }> {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvases.push(canvas)
  const renderer = new CountingRenderer({ canvas, forceWebGL: true })
  const gl = new SlowGl(latencyMs)
  Object.defineProperty(renderer, 'backend', { value: { gl } })
  renderer.slowGl = gl
  const root = createRoot(canvas)
  await act(async () => {
    await root.configure({ gl: renderer, frameloop: 'always', size: { width: 100, height: 100, top: 0, left: 0 } })
  })
  await act(async () => {
    root.render(h(Animated))
  })
  return { renderer, gl, root }
}

it('draws on every refresh on WebGL when each frame finishes within two refreshes', async () => {
  const { renderer } = await webglCanvas(REFRESH_MS * 1.3)
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 10)
  const before = renderer.draws
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 60)
  expect(renderer.draws - before).toBeGreaterThanOrEqual(59)
  expect(renderer.mostUnfinishedAtDraw).toBeLessThanOrEqual(1)
})

it('keeps two frames unfinished at most and resumes on the refresh after one finishes when the GPU is slower than two refreshes', async () => {
  const { renderer } = await webglCanvas(REFRESH_MS * 6)
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 10)
  const before = renderer.draws
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 70)
  expect(renderer.draws - before).toBe(20)
  expect(renderer.mostUnfinishedAtDraw).toBeLessThanOrEqual(1)
})

it('draws again when the last frame callback unmounts while the canvas waits for the GPU', async () => {
  const { renderer, root } = await webglCanvas(Number.POSITIVE_INFINITY)
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 10)
  expect(renderer.draws).toBe(2)
  await act(async () => {
    root.render(null)
  })
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 10)
  expect(renderer.draws).toBeGreaterThanOrEqual(10)
})

it('records one interval sample per frame and shares the adapted idle-resume step across sibling callbacks', async () => {
  const firstSteps: number[] = []
  const secondSteps: number[] = []
  function TwoCallbacks() {
    useCanvasFrame((_, dt) => firstSteps.push(dt * 1000))
    useCanvasFrame((_, dt) => secondSteps.push(dt * 1000))
    return null
  }
  const { root } = await webglCanvas(1)
  const store = root.render(h(TwoCallbacks))
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 8)
  const beforeIdle = firstSteps.length
  expect(beforeIdle).toBeGreaterThanOrEqual(6)
  expect(secondSteps).toEqual(firstSteps)

  store.getState().setFrameloop('demand')
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
  const settled = firstSteps.length
  await vi.advanceTimersByTimeAsync(500)
  store.getState().invalidate()
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
  expect(firstSteps.length).toBe(settled + 1)
  expect(secondSteps.at(-1)).toBe(firstSteps.at(-1))
  expect(firstSteps.at(-1)).toBeLessThanOrEqual(REFRESH_MS + 1)
})

it('steps each hand-advanced frame by its own delta when global effects do not run', async () => {
  const steps: number[] = []
  function Callback() {
    useCanvasFrame((_, dt) => steps.push(Math.round(dt * 1000)))
    return null
  }
  const { root } = await webglCanvas(1)
  const store = root.render(h(Callback))
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 3)
  store.getState().setFrameloop('never')
  await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
  steps.length = 0
  const { clock, advance } = store.getState()
  const from = clock.elapsedTime
  for (const at of [0.02, 0.03, 0.042]) advance(from + at, false)
  expect(steps.slice(1)).toEqual([10, 12])
})
