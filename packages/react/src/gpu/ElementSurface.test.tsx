// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { ElementSurface, type ElementSurfaceProps } from './ElementSurface'
import { stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals } from './host'
import { sizeViewport } from './surfaceLandingTestHost'
import { drawItemsAt, makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

type SurfaceStatus = Parameters<NonNullable<ElementSurfaceProps['onStatusChange']>>[0]

let onRepaint = () => {}
let capture: ReturnType<typeof makeCrossingTestCapture>['capture']
const cleanups: (() => void)[] = []

beforeEach(() => {
  Object.assign(document, { getAnimations: () => [] })
  onRepaint = () => {}
  const fixture = makeCrossingTestCapture(() => onRepaint())
  capture = fixture.capture
  capture.painted = true
  capture.paintCount = 1
  setCaptureEngine(fixture.engine)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  setCaptureEngine(null)
  document.body.replaceChildren()
})

function mount(canvasId: string) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  internal.setEngine(makeCrossingTestEngine({
    onUpload: () => {}, uploaded: () => true, uploadedGen: () => capture.paintCount, uploadedRead: () => capture.paintCount,
  }))
  host.renderer = stubRenderer().renderer
  internal.setRendererStatus('ready')
  sizeViewport(host)
  const column = document.createElement('div')
  const element = document.createElement('div')
  element.textContent = 'A card'
  element.getBoundingClientRect = () => new DOMRect(10, 10, 120, 40)
  column.append(element)
  const container = document.createElement('div')
  document.body.append(column, container)
  const root: Root = createRoot(container)
  const statuses: SurfaceStatus[] = []
  const show = (inScene: boolean) => flushSync(() => {
    root.render(createElement(ElementSurface, { canvasId, element, inScene, onStatusChange: (status: SurfaceStatus) => { statuses.push(status) } }))
  })
  let elapsed = 0
  const drawUntil = (done: () => boolean) => vi.waitFor(() => {
    const [surface] = internal.surfaces.values()
    elapsed += 16
    for (const item of surface ? drawItemsAt(surface, host.viewport, elapsed) : []) item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
    if (!done()) throw new Error(`Still ${JSON.stringify(statuses.at(-1))}`)
  }, { timeout: 4000, interval: 4 })
  cleanups.push(() => {
    flushSync(() => root.unmount())
    host.renderer = null
    internal.setRendererStatus('canvas-missing')
    internal.setEngine(null)
  })
  return { column, statuses, show, drawUntil, latest: () => statuses.at(-1), registered: () => internal.surfaces.size }
}

it('reports a copy behind while the scene still draws it on its way out, and not once the page shows', async () => {
  const { column, show, drawUntil, latest } = mount('element-leaving')
  show(true)
  await drawUntil(() => latest()?.presentation === 'scene' && latest()?.copyBehind === false)
  show(false)
  column.className = 'dark'
  await vi.waitFor(() => { expect(latest()).toMatchObject({ requestedInScene: false, presentation: 'scene', copyBehind: true }) })
  await drawUntil(() => latest()?.presentation === 'page')
  expect(latest()?.copyBehind).toBe(false)
})

it('reports no copy behind while a change is copied out of the scene', async () => {
  const { column, statuses, show, drawUntil, latest, registered } = mount('element-out-of-scene')
  show(true)
  await drawUntil(() => latest()?.presentation === 'scene' && latest()?.copyBehind === false)
  show(false)
  await drawUntil(() => latest()?.presentation === 'page' && registered() === 0)
  statuses.length = 0
  column.className = 'dark'
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(statuses.filter((status) => status.copyBehind)).toEqual([])
})

it('reports no copy behind on its return, when the copy landed as the Surface left the scene', async () => {
  const { column, statuses, show, drawUntil, latest, registered } = mount('element-new-source')
  show(true)
  await drawUntil(() => latest()?.presentation === 'scene' && latest()?.copyBehind === false)
  capture.paintCount = 8
  const left = new Promise<void>((resolve) => {
    onRepaint = () => {
      onRepaint = () => {}
      queueMicrotask(() => { show(false); resolve() })
    }
  })
  column.className = 'dark'
  await left
  capture.paintCount = 7
  await drawUntil(() => latest()?.presentation === 'page' && registered() === 0)
  capture.paintCount = 1
  statuses.length = 0
  show(true)
  await drawUntil(() => latest()?.presentation === 'scene' && latest()?.isTransitioning === false)
  expect(capture.created).toBe(2)
  expect(statuses.filter((status) => status.copyBehind)).toEqual([])
})
