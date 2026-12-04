// @vitest-environment happy-dom

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { attachSurfaceLight, createSurfaceLight } from '../primitives/surface/surfaceLight'
import { invalidateForKeyLight, selectSurfaceMaterial } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals, requestGpuFrame } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

it('wakes only the hosts observing a shared key and notices a newly registered callback', () => {
  const { engine } = makeCrossingTestCapture(() => {})
  setCaptureEngine(engine)
  const ids = ['shared-key-finish', 'shared-key-unlit'] as const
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
  const show = (onFrame?: () => boolean) => flushSync(() => root.render(
    <>
      <Surface canvasId={ids[0]} size={[120, 80]} finish={finish}><div>Finish</div></Surface>
      <Surface canvasId={ids[1]} size={[120, 80]} onFrame={onFrame}><div>Unlit</div></Surface>
    </>,
  ))

  try {
    show()
    wakes.length = 0
    key.set({ x: 125 })
    expect([...wakes]).toEqual([ids[0]])
    wakes.length = 0
    requestGpuFrame(ids[1])
    expect([...wakes]).toEqual([ids[1]])
    show(() => false)
    wakes.length = 0
    key.set({ x: 175 })
    expect([...wakes]).toEqual(ids)
    expect(notices).toEqual([50, 125, 175])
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
