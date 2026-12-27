import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { RectAreaLightNode, WebGPURenderer } from 'three/webgpu'
import type { BakedEnvironment } from '../environment/bakeEnvironment'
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
  it('lights as a point while the softbox tables fail to load, and as the softbox once a retry loads them', async () => {
    vi.stubGlobal('reportError', vi.fn())
    vi.spyOn(RectAreaLightNode, 'setLTC').mockImplementationOnce(() => { throw new Error('offline') })
    const { bake, finish } = bakesByHand()
    const created = createFinishRig(renderer, () => {}, bake)
    const told: string[] = []
    created.rig.subscribe(() => told.push(created.rig.keyKind()))
    created.configure(studioLightingOf({ key: {} }))
    created.connect()
    created.rig.prepare('even')
    finish[0]?.()
    await vi.waitFor(() => expect(created.rig.ready('even')).toBe(true))

    created.configure(studioLightingOf({ key: { size: [200, 120] } }))
    created.apply()
    expect(created.rig.ready('even')).toBe(false)
    await vi.waitFor(() => expect(created.rig.ready('even')).toBe(true))
    expect(created.rig.keyKind()).toBe('point')
    await vi.waitFor(() => expect(told.at(-1)).toBe('softbox'), { timeout: 4000 })
    expect(created.rig.ready('even')).toBe(true)
    expect(reportError).toHaveBeenCalledTimes(1)
    created.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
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
