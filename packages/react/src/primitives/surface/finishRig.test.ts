import { describe, expect, it, vi } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
import { createFinishRig, studioLightingOf } from './finishRig'
import { bakeObjectKey } from './surfacePipelineKey'

describe('createFinishRig', () => {
  it('loads the softbox when a plain key gains a size after connect', async () => {
    const created = createFinishRig(Object.create(WebGPURenderer.prototype), () => {}, bakeObjectKey)
    created.configure(studioLightingOf({ key: {} }))
    created.connect()
    expect(created.rig.keyKind()).toBe('point')

    created.configure(studioLightingOf({ key: { size: [200, 120] } }))
    created.apply()

    await vi.waitFor(() => expect(created.rig.keyKind()).toBe('softbox'))
    created.dispose()
  })
})
