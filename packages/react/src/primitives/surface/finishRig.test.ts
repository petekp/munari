import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
import { bakeEnvironment, type BakedEnvironment } from '../environment/bakeEnvironment'
import { createFinishRig, studioLightingOf } from './finishRig'

const renderer: WebGPURenderer = Object.create(WebGPURenderer.prototype)

function bakesByHand() {
  const finish: (() => THREE.Texture)[] = []
  const bake = () => new Promise<BakedEnvironment>((resolve) => {
    finish.push(() => {
      const texture = new THREE.Texture()
      resolve({ texture, faceSize: 256, dispose: () => texture.dispose() })
      return texture
    })
  })
  return { bake, finish }
}

describe('createFinishRig', () => {
  it('loads the softbox when a plain key gains a size after connect', async () => {
    const created = createFinishRig(renderer, () => {}, bakeEnvironment)
    created.configure(studioLightingOf({ key: {} }))
    created.connect()
    expect(created.rig.keyKind()).toBe('point')

    created.configure(studioLightingOf({ key: { size: [200, 120] } }))
    created.apply()

    await vi.waitFor(() => expect(created.rig.keyKind()).toBe('softbox'))
    created.dispose()
  })

  it('keeps what a finish reflects until a new panel has its room, and bakes nothing after that', async () => {
    vi.stubGlobal('reportError', vi.fn())
    const { bake, finish } = bakesByHand()
    const created = createFinishRig(renderer, () => {}, bake)
    const show = (lighting: Parameters<typeof studioLightingOf>[0]) => {
      created.configure(studioLightingOf(lighting))
      created.apply()
    }
    created.configure(studioLightingOf({}))
    created.connect()
    created.rig.prepare('even')
    const filledRoom = finish[0]?.()
    await vi.waitFor(() => expect(created.rig.reflection('even')).toEqual({ environment: filledRoom, panel: null }))
    const before = created.rig.reflection('even')

    show({ panel: {} })
    await vi.waitFor(() => expect(finish).toHaveLength(2))
    expect(created.rig.reflection('even')).toBe(before)
    const emptyRoom = finish[1]?.()
    await vi.waitFor(() => expect(created.rig.reflection('even')?.environment).toBe(emptyRoom))
    const withPanel = created.rig.reflection('even')
    expect(withPanel?.panel).not.toBeNull()

    show({ panel: { direction: 10, brightness: 2 } })
    expect(created.rig.reflection('even')).toBe(withPanel)
    show({})
    expect(created.rig.reflection('even')).toEqual({ environment: filledRoom, panel: null })
    show({ panel: {} })
    expect(created.rig.reflection('even')).toEqual(withPanel)
    expect(finish).toHaveLength(2)
    expect(reportError).not.toHaveBeenCalled()
    created.dispose()
    vi.unstubAllGlobals()
  })
})
