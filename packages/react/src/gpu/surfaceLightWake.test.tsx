// @vitest-environment happy-dom

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { attachSurfaceLight, createSurfaceLight } from '../primitives/surface/surfaceLight'
import { invalidateForKeyLight, selectSurfaceMaterial } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals } from './host'
import { requestGpuFrame } from './hostControls'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import type { GpuMaterial } from './webgpu'

const customMaterial = (readsKeyLight: boolean | undefined) => asGpu<GpuMaterial>({
  ready: Promise.resolve(),
  isReady: () => true,
  usesDynamicFrameOffset: true,
  readsKeyLightPosition: false,
  readsKeyLight,
  readsCameraPosition: false,
  ensureBindGroup: () => null,
  pipelineFor: () => null,
  writeCustomUniforms() {},
  updateFrameUniforms() {},
  dispose() {},
})

it('wakes only the hosts whose draws read a shared key and notices a newly registered callback', () => {
  const { engine } = makeCrossingTestCapture(() => {})
  setCaptureEngine(engine)
  const ids = ['shared-key-finish', 'shared-key-unlit', 'shared-key-custom'] as const
  const key = createSurfaceLight({ x: 50 })
  const wakes: string[] = []
  const notices: (number | null)[] = []
  const hosts = ids.map(id => {
    const host = getOrCreateGpuHost(id)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('Missing test canvas')
    host.renderer = stubRenderer().renderer
    internal.setEngine({ ...makeCrossingTestEngine(), selectSurfaceMaterial })
    const detachWake = internal.setScheduler(() => wakes.push(id))
    const detachLight = attachSurfaceLight(key, () => invalidateForKeyLight(host))
    return { host, internal, detachWake, detachLight }
  })
  const unsubscribe = key.subscribe(({ x }) => notices.push(x))
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const finish = { color: '#1984c2' }
  const show = (custom: GpuMaterial, onFrame?: () => boolean) => flushSync(() => root.render(
    <>
      <Surface canvasId={ids[0]} size={[120, 80]} finish={finish}><div>Finish</div></Surface>
      <Surface canvasId={ids[1]} size={[120, 80]} onFrame={onFrame}><div>Unlit</div></Surface>
      <Surface canvasId={ids[2]} size={[120, 80]} materialFactory={{ create: () => custom }}><div>Custom</div></Surface>
    </>,
  ))
  const wakesForMove = (x: number) => {
    wakes.length = 0
    key.set({ x })
    return [...wakes]
  }

  try {
    show(customMaterial(false))
    expect(wakesForMove(125)).toEqual([ids[0]])
    wakes.length = 0
    requestGpuFrame(ids[1])
    expect([...wakes]).toEqual([ids[1]])
    show(customMaterial(false), () => false)
    expect(wakesForMove(150)).toEqual([ids[0]])
    show(customMaterial(true), () => false)
    expect(wakesForMove(175)).toEqual([ids[0], ids[2]])
    show(customMaterial(undefined))
    expect(wakesForMove(200)).toEqual([ids[0], ids[2]])
    expect(notices).toEqual([50, 125, 150, 175, 200])
  } finally {
    flushSync(() => root.unmount())
    container.remove()
    unsubscribe()
    setCaptureEngine(null)
    for (const { host, internal, detachWake, detachLight } of hosts) {
      detachWake()
      detachLight()
      host.renderer = null
      internal.setEngine(null)
    }
  }
})
