import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import type { GpuGeometry } from './gpuGeometry'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { mat4FromPositionEulerScale, mat4Identity, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import { createSolidFrames, drawsTurned, type FrameRequest } from './solidFrames'
import { createSurfacePipeline, DEPTH_TEST_ONLY } from './surfacePipelineDepth'

const CANVAS = { width: 800, height: 600 }
const EYE = CANVAS.height / 2 / Math.tan(Math.PI / 8)
const HALF = { x: 120, y: 80 }

interface Turn { readonly x?: number; readonly z?: number; readonly rx?: number; readonly ry?: number; readonly rz?: number; readonly scale?: number }

function card({ x = 0, z = 0, rx = 0, ry = 0, rz = 0, scale = 1 }: Turn, overrides: Partial<GpuDrawItem> = {}): GpuDrawItem {
  const view = mat4Identity()
  view[14] = -EYE
  const world = mat4FromPositionEulerScale(x, 0, z, rx, ry, rz, scale, scale, 1, mat4Identity())
  const projection = mat4PerspectiveZeroToOne(45, CANVAS.width / CANVAS.height, 1, 5000)
  return asGpu<GpuDrawItem>({
    colorWrite: true,
    geometry: asGpu<GpuGeometry>({ deformed: false, bounds: { minX: -HALF.x, minY: -HALF.y, minZ: 0, maxX: HALF.x, maxY: HALF.y, maxZ: 0 } }),
    material: asGpu<GpuMaterial>({}),
    mvp: mat4Multiply(projection, mat4Multiply(view, world)),
    ...overrides,
  })
}

const isTurned = (item: GpuDrawItem) => drawsTurned(item, CANVAS.width, CANVAS.height)

describe('drawsTurned', () => {
  it('keeps an upright card at one sample wherever it moves and however it scales', () => {
    expect(isTurned(card({}))).toBe(false)
    expect(isTurned(card({ x: 213.37, z: 90, scale: 1.31 }))).toBe(false)
  })

  it('sees a turn about each axis, down to a corner a quarter of a pixel out of line', () => {
    expect(isTurned(card({ rx: 0.1 }))).toBe(true)
    expect(isTurned(card({ ry: 0.1 }))).toBe(true)
    expect(isTurned(card({ rz: 0.25 / (2 * HALF.x) }))).toBe(true)
    expect(isTurned(card({ rz: 0.05 / (2 * HALF.x) }))).toBe(false)
  })

  it('sees a card that reaches behind the camera', () => {
    expect(isTurned(card({ z: EYE + 1 }))).toBe(true)
  })

  it('sees a bent mesh and a material that moves its vertices, which the pose does not show', () => {
    const { geometry } = card({})
    expect(isTurned(card({}, { geometry: { ...geometry, deformed: true } }))).toBe(true)
    expect(isTurned(card({}, { material: asGpu<GpuMaterial>({ deformsVertices: true }) }))).toBe(true)
  })

  it('ignores a turned draw that shows no card edge: one that writes no color, or a shadow', () => {
    expect(isTurned(card({ rz: 0.1 }, { colorWrite: false }))).toBe(false)
    expect(isTurned(card({ rz: 0.1 }, { layer: -1 }))).toBe(false)
  })
})

interface PendingBuild { readonly samples: number; finish(): void; fail(reason: string): void }

function createCanvas() {
  const { device } = stubRenderer().renderer
  const pending: PendingBuild[] = []
  Object.assign(device, {
    createRenderPipelineAsync: ({ multisample }: GPURenderPipelineDescriptor) =>
      new Promise<GPURenderPipeline>((resolve, reject) => {
        pending.push({
          samples: multisample?.count ?? 1,
          finish: () => resolve(asGpu<GPURenderPipeline>({})),
          fail: (reason) => reject(new Error(reason)),
        })
      }),
  })
  const settle = async (end: (build: PendingBuild) => void) => {
    const build = pending.shift()
    if (!build) throw new Error('no build is running')
    end(build)
    await vi.advanceTimersByTimeAsync(0)
    return build.samples
  }
  const createPipeline = () => createSurfacePipeline(device, DEPTH_TEST_ONLY, true, asGpu<GPURenderPipelineDescriptor>({}))
  const buildFlat = async () => {
    const built = createPipeline()
    await settle((build) => build.finish())
    return built
  }
  return {
    device, pending, createPipeline, buildFlat,
    finishBuild: () => settle((build) => build.finish()),
    failBuild: () => settle((build) => build.fail('out of memory')),
  }
}

function frame(pipelines: readonly GPURenderPipeline[], turn: Turn = { rz: 0.1 }): FrameRequest {
  const items = pipelines.map(() => card(turn))
  return {
    items,
    drawn: items.map((_, index) => index),
    bind: (item) => ({ pipe: pipelines[items.indexOf(item)] ?? asGpu<GPURenderPipeline>({}), bg: asGpu<GPUBindGroup>({}), extras: [] }),
    canvas: asGpu<GPUTexture>({ ...CANVAS, createView: () => asGpu<GPUTextureView>({}) }),
    hasBackdropPass: false,
  }
}

describe('createSolidFrames', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', (run: () => void) => setTimeout(run, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('builds one version at a time, draws flat until the frame has them all, then asks for one redraw', async () => {
    const { device, pending, buildFlat, finishBuild } = createCanvas()
    const pipelines = [await buildFlat(), await buildFlat()]
    const redraw = vi.fn()
    const solid = createSolidFrames(device, 'bgra8unorm', redraw)
    await vi.advanceTimersByTimeAsync(0)
    expect(pending).toHaveLength(1)
    expect(solid.passes(frame(pipelines))).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(pending).toHaveLength(1)

    expect(await finishBuild()).toBe(4)
    expect(pending).toHaveLength(1)
    expect(solid.passes(frame(pipelines))).toBeNull()
    expect(redraw).not.toHaveBeenCalled()

    expect(await finishBuild()).toBe(4)
    expect(redraw).toHaveBeenCalledOnce()
    expect(solid.passes(frame(pipelines))).not.toBeNull()
    expect(solid.passes(frame(pipelines, {}))).toBeNull()
  })

  it('holds a pipeline built for a solid canvas back until its version is built, so its first draw does not turn the canvas flat', async () => {
    const { device, buildFlat, createPipeline, finishBuild } = createCanvas()
    const first = await buildFlat()
    const solid = createSolidFrames(device, 'bgra8unorm', () => {})
    await vi.advanceTimersByTimeAsync(0)
    await finishBuild()
    solid.passes(frame([first]))

    const onReady = vi.fn()
    const second = createPipeline().then((pipeline) => { onReady(); return pipeline })
    expect(await finishBuild()).toBe(1)
    expect(onReady).not.toHaveBeenCalled()
    expect(await finishBuild()).toBe(4)
    expect(onReady).toHaveBeenCalledOnce()
    expect(solid.passes(frame([first, await second]))).not.toBeNull()
  })

  it('keeps its textures through a flat frame of a swinging card, and frees them once the canvas has been flat for a second', async () => {
    const { device, buildFlat, finishBuild } = createCanvas()
    const pipeline = await buildFlat()
    const createTexture = vi.spyOn(device, 'createTexture')
    const solid = createSolidFrames(device, 'bgra8unorm', () => {})
    await vi.advanceTimersByTimeAsync(0)
    await finishBuild()
    solid.passes(frame([pipeline]))
    const textures = createTexture.mock.results.map(({ value }) => vi.spyOn(value, 'destroy'))
    expect(textures.length).toBeGreaterThan(0)

    solid.passes(frame([pipeline], {}))
    await vi.advanceTimersByTimeAsync(900)
    solid.passes(frame([pipeline]))
    await vi.advanceTimersByTimeAsync(5000)
    for (const destroy of textures) expect(destroy).not.toHaveBeenCalled()

    solid.passes(frame([pipeline], {}))
    solid.passes(frame([pipeline], {}))
    await vi.advanceTimersByTimeAsync(1000)
    for (const destroy of textures) expect(destroy).toHaveBeenCalledOnce()
  })

  it('keeps the canvas flat, and still lets new materials draw, when a version cannot be built', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { device, buildFlat, failBuild } = createCanvas()
    const pipeline = await buildFlat()
    const redraw = vi.fn()
    const solid = createSolidFrames(device, 'bgra8unorm', redraw)
    await vi.advanceTimersByTimeAsync(0)
    await failBuild()
    expect(solid.passes(frame([pipeline]))).toBeNull()
    expect(solid.passes(frame([pipeline]))).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]?.join(' ')).toContain('out of memory')
    await expect(buildFlat()).resolves.toBeDefined()
  })

  it('builds only what the last frame drew with while the canvas draws, and the rest once it rests', async () => {
    const { device, pending, buildFlat, finishBuild } = createCanvas()
    await buildFlat()
    const drawn = await buildFlat()
    let rests = false
    const solid = createSolidFrames(device, 'bgra8unorm', () => {}, () => rests)
    solid.passes(frame([drawn], {}))
    await vi.advanceTimersToNextTimerAsync()
    expect(await finishBuild()).toBe(4)
    expect(solid.passes(frame([drawn]))).not.toBeNull()
    for (let turn = 0; turn < 5; turn++) await vi.advanceTimersToNextTimerAsync()
    expect(pending).toHaveLength(0)

    rests = true
    await vi.advanceTimersToNextTimerAsync()
    expect(await finishBuild()).toBe(4)
    solid.dispose()
  })

  it('settles prepare() when the last version is built, and when the canvas goes away first', async () => {
    const { device, buildFlat, finishBuild } = createCanvas()
    await buildFlat()
    const solid = createSolidFrames(device, 'bgra8unorm', () => {})
    const prepared = vi.fn()
    void solid.prepare(true).then(prepared)
    await vi.advanceTimersByTimeAsync(0)
    await finishBuild()
    await vi.advanceTimersByTimeAsync(0)
    expect(prepared).not.toHaveBeenCalled()
    await finishBuild()
    expect(prepared).toHaveBeenCalledOnce()

    await buildFlat()
    void solid.prepare(true).then(prepared)
    solid.dispose()
    await finishBuild()
    expect(prepared).toHaveBeenCalledTimes(2)
  })

  it('keeps the canvas flat when a draw uses a pipeline the page built by hand', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { device, pending } = createCanvas()
    const solid = createSolidFrames(device, 'bgra8unorm', () => {})
    const byHand = asGpu<GPURenderPipeline>({})
    expect(solid.passes(frame([byHand]))).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(pending).toHaveLength(0)
    expect(solid.passes(frame([byHand]))).toBeNull()
  })
})
