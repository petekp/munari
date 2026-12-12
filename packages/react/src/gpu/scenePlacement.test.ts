// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { getOrCreateGpuHost } from './host'
import { endScenePlacement, followCanvasMoves, syncScenePlacement } from './scenePlacement'
import { createSurfaceHoldState } from './surfaceResources'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function liftedOnCanvas(id: string, page: { top: number }) {
  const host = getOrCreateGpuHost(id)
  const box = document.createElement('div')
  const canvas = document.createElement('canvas')
  const slot = document.createElement('div')
  box.append(canvas, slot)
  document.body.append(box)
  host.canvas = canvas
  vi.spyOn(box, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, page.top, 400, 300))
  vi.spyOn(slot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(20, page.top + 20, 100, 80))
  const key = createSurfaceHoldState()
  syncScenePlacement(key, host, slot, true, () => {})
  return { canvas, key }
}

it('re-places every canvas that moved with its slots when one canvas fails to', async () => {
  vi.useFakeTimers()
  const microtasks: (() => void)[] = []
  const page = { top: 0 }
  const failing = liftedOnCanvas('scene-placement-failing', page)
  const following = liftedOnCanvas('scene-placement-following', page)
  const follow = vi.fn()
  followCanvasMoves(failing.canvas, () => { throw new Error('re-placement failed') })
  followCanvasMoves(following.canvas, follow)
  try {
    await vi.advanceTimersToNextFrame()
    vi.stubGlobal('queueMicrotask', (task: () => void) => { microtasks.push(task) })
    page.top = 80
    await vi.advanceTimersToNextFrame()
    vi.unstubAllGlobals()
    const failures = microtasks.flatMap((task) => {
      try {
        task()
        return []
      } catch (error) {
        return [error]
      }
    })
    expect(failures).toHaveLength(1)
    expect(follow).toHaveBeenCalledTimes(1)
  } finally {
    endScenePlacement(failing.key)
    endScenePlacement(following.key)
  }
})
