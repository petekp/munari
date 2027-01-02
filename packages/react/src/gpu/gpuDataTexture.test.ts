import { describe, expect, it } from 'vitest'
import { createGpuDataTexture } from './gpuDataTexture'
import { beginGpuFrame, endGpuFrame } from './gpuRetire'
import { stubRenderer } from './gpuTestDoubles'

describe('createGpuDataTexture', () => {
  it('uploads byte data lazily per renderer and destroys on dispose', () => {
    const stub = stubRenderer()
    const dataTex = createGpuDataTexture('r8unorm')
    expect(dataTex.getView(stub.renderer)).toBeNull()

    dataTex.update(4, 3, new Uint8Array(12).fill(128))
    const v1 = dataTex.getView(stub.renderer)
    expect(v1).not.toBeNull()
    expect(stub.writes).toEqual([{ width: 4, height: 3, bytesPerRow: 4, len: 12 }])

    dataTex.dispose()
    expect(stub.createdTextures[0]?.destroyed).toBe(true)
    expect(stub.disposeHandlers).toEqual([])
  })

  it('keeps a resized byte texture for the frame that bound it, then destroys it', () => {
    const stub = stubRenderer()
    const dataTex = createGpuDataTexture('r8unorm')
    beginGpuFrame(stub.renderer.device)
    dataTex.update(4, 3, new Uint8Array(12))
    dataTex.getView(stub.renderer)
    dataTex.update(8, 3, new Uint8Array(24))
    dataTex.getView(stub.renderer)
    expect(stub.createdTextures.map((t) => t.destroyed)).toEqual([false, false])
    endGpuFrame(stub.renderer.device)
    expect(stub.createdTextures.map((t) => t.destroyed)).toEqual([true, false])
  })

  it('destroys the current byte texture when its renderer is disposed after a resize', () => {
    const stub = stubRenderer()
    const dataTex = createGpuDataTexture('r8unorm')
    beginGpuFrame(stub.renderer.device)
    dataTex.update(4, 3, new Uint8Array(12))
    dataTex.getView(stub.renderer)
    dataTex.update(8, 3, new Uint8Array(24))
    dataTex.getView(stub.renderer)
    stub.renderer.dispose()
    expect(stub.createdTextures.map((t) => t.destroyed)).toEqual([true, true])
  })
})
