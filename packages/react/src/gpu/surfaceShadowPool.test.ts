import { describe, expect, it, vi } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { mat4Identity } from './math'
import { createGpuSurfaceShadow } from './surfaceShadow'
import { createPlaneGeometry, deformGpuGeometry, type GpuFrameContext, type GpuMaterial } from './webgpu'
import { orderDraws } from './webgpuDraws'

describe('surface shadow pool', () => {
  it('flushes multiple flat shadows changing in one frame with a single writeBuffer call and no vertex writes', async () => {
    const { renderer } = stubRenderer()
    const shadows = Array.from({ length: 4 }, () => createGpuSurfaceShadow(renderer, {}))
    const [firstShadow, secondShadow] = shadows
    if (!firstShadow || !secondShadow) throw new Error('Expected shadow handles')
    const draw = (shadow: (typeof shadows)[number], z: number) => shadow.updateDrawItem({
      size: [120, 72],
      viewportSize: [800, 600],
      camera: [600, 1, 0, 0],
      cameraPos: [0, 0, 600],
      radii: [8, 8, 8, 8],
      pose: { x: 0, y: 0, z },
      light: [-180, 108, 400],
      viewProj: mat4Identity(),
      view: asGpu<GPUTextureView>({}),
      sampler: asGpu<GPUSampler>({}),
      surfaceShare: [1, 1],
      colorWrite: true,
      renderOrder: 0,
    })
    const flush = () => renderer.render([], asGpu<GpuFrameContext>({}), () => {})
    try {
      await vi.waitFor(() => {
        if (!shadows.every((shadow) => shadow.isReady())) throw new Error('Shadows not ready')
      })
      for (const shadow of shadows) draw(shadow, 10)
      flush()
      const writeBuffer = vi.spyOn(renderer.device.queue, 'writeBuffer')
      const firstQuad = draw(firstShadow, 24)?.[0]?.geometry
      for (const shadow of shadows) draw(shadow, 24)
      expect(writeBuffer).not.toHaveBeenCalled()
      flush()
      expect(writeBuffer).toHaveBeenCalledTimes(1)
      expect(writeBuffer.mock.calls[0]?.[0]).not.toBe(firstQuad?.posBuffer)
      expect(draw(secondShadow, 24)?.[0]?.geometry).toBe(firstQuad)
    } finally {
      for (const shadow of shadows) shadow.dispose()
    }
  })

  it('grows the shared uniform pool past initial capacity, preserves live slots, and rebinds group 1', async () => {
    const { renderer, bindGroups } = stubRenderer()
    const shadows = Array.from({ length: 32 }, () => createGpuSurfaceShadow(renderer, {}))
    const firstShadow = shadows[0]
    if (!firstShadow) throw new Error('Expected first shadow')
    const draw = (shadow: (typeof shadows)[number], z: number, radius: number) => shadow.updateDrawItem({
      size: [120, 72],
      viewportSize: [800, 600],
      camera: [600, 1, 0, 0],
      cameraPos: [0, 0, 600],
      radii: [radius, radius, radius, radius],
      pose: { x: 0, y: 0, z },
      light: [-180, 108, 400],
      viewProj: mat4Identity(),
      view: asGpu<GPUTextureView>({}),
      sampler: asGpu<GPUSampler>({}),
      surfaceShare: [1, 1],
      colorWrite: true,
      renderOrder: 0,
    })
    const flush = () => renderer.render([], asGpu<GpuFrameContext>({}), () => {})
    try {
      await vi.waitFor(() => {
        if (!firstShadow.isReady()) throw new Error('Shadows not ready')
      })
      const firstItem = draw(firstShadow, 20, 13)?.[0]
      const firstBg = firstItem?.material.extraBindGroups?.()[0]
      const initialBuffer = bindGroups.at(-1)?.[0]?.resource
      flush()
      const extra = createGpuSurfaceShadow(renderer, {})
      shadows.push(extra)
      await vi.waitFor(() => {
        if (!extra.isReady()) throw new Error('Extra shadow not ready')
      })
      draw(extra, 20, 29)
      const writeBuffer = vi.spyOn(renderer.device.queue, 'writeBuffer')
      flush()
      expect(writeBuffer).toHaveBeenCalledTimes(1)
      const call = writeBuffer.mock.calls[0]
      expect(call).toBeDefined()
      if (!call) return
      const [, byteOffset, data, dataOffset] = call
      expect(byteOffset).toBe(0)
      if (!(data instanceof Float32Array)) throw new Error('Expected Float32Array payload')
      expect(data[dataOffset ?? 0]).toBe(13)
      const reboundBg = firstItem?.material.extraBindGroups?.()[0]
      const reboundBuffer = bindGroups.at(-1)?.[0]?.resource
      expect(reboundBg).not.toBe(firstBg)
      if (!initialBuffer || !('buffer' in initialBuffer) || !reboundBuffer || !('buffer' in reboundBuffer)) {
        throw new Error('Missing shadow uniform buffer binding')
      }
      expect(reboundBuffer.buffer).not.toBe(initialBuffer.buffer)
    } finally {
      for (const shadow of shadows) shadow.dispose()
    }
  })

  it('preserves list order between a deformed shadow and a flat shadow at the same renderOrder', async () => {
    const { renderer } = stubRenderer()
    const flatShadow = createGpuSurfaceShadow(renderer, {})
    const bentShadow = createGpuSurfaceShadow(renderer, {})
    const size = [120, 72] as const
    const bentGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
    const cardMaterial = asGpu<GpuMaterial>({})
    deformGpuGeometry(bentGeo, size, (x, y) => ({ x, y, z: 14 * Math.sin(x / 20) }))
    bentShadow.prewarmDeformed(cardMaterial, bentGeo)
    const base = {
      size,
      viewportSize: [800, 600],
      camera: [600, 1, 0, 0],
      cameraPos: [0, 0, 600],
      radii: [4, 4, 4, 4],
      pose: { x: 0, y: 0, z: 48 },
      light: [-180, 108, 400],
      viewProj: mat4Identity(),
      view: asGpu<GPUTextureView>({}),
      sampler: asGpu<GPUSampler>({}),
      surfaceShare: [1, 1],
      colorWrite: true,
      renderOrder: 0,
    } as const
    try {
      const bentPart = await vi.waitFor(() => {
        const found = bentShadow.updateDrawItem({ ...base, cardMaterial, cardGeo: bentGeo, worldMat: mat4Identity() })?.find((part) => Boolean(part.prePass))
        if (!found) throw new Error('Deformed shadow not ready')
        return found
      })
      const flatPart = await vi.waitFor(() => {
        const found = flatShadow.updateDrawItem(base)?.[0]
        if (!found) throw new Error('Flat shadow not ready')
        return found
      })
      expect(orderDraws([bentPart, flatPart]).baseIndices).toEqual([0, 1])
      expect(orderDraws([flatPart, bentPart]).baseIndices).toEqual([0, 1])
    } finally {
      flatShadow.dispose()
      bentShadow.dispose()
      bentGeo.dispose()
    }
  })
})
