// @vitest-environment happy-dom
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Loading, LoadingPending, useLoadingStatus, useLoadingWait, type LoadingReport, type LoadingStatus } from './loading'
import { createSurfaceStore, type SurfaceStore } from './surface/surfaceHandle'
import { useSceneSurfaceLoading } from './surface/surfaceLoading'

const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
let clock = 0
let root: Root | null = null

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  frames.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function runFrames(count: number, step = 16) {
  for (let index = 0; index < count; index++) {
    clock += step
    const due = [...frames.values()]
    frames.clear()
    act(() => {
      for (const callback of due) callback(clock)
    })
  }
}

function render(node: ReactNode) {
  if (!root) {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  const target = root
  act(() => target.render(node))
}

function Wait({ label, state }: { label: string; state: boolean | Error }) {
  useLoadingWait(label, state)
  return null
}

it('loads after a wait clears and two checks agree, and reports it once', () => {
  const loaded = vi.fn<(report: LoadingReport) => void>()
  render(h(Loading, { onLoaded: loaded }, h(Wait, { label: 'data', state: false })))
  runFrames(5)
  expect(loaded).not.toHaveBeenCalled()
  render(h(Loading, { onLoaded: loaded }, h(Wait, { label: 'data', state: true })))
  runFrames(1)
  expect(loaded).not.toHaveBeenCalled()
  runFrames(5)
  expect(loaded).toHaveBeenCalledTimes(1)
  expect(loaded.mock.calls[0]?.[0].entries).toEqual([{ kind: 'wait', label: 'data', status: 'done' }])
})

function setVisibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

it('sends one late notice from frame time and keeps waiting', () => {
  const loaded = vi.fn()
  const late = vi.fn()
  render(h(Loading, { onLoaded: loaded, late: { afterMs: 100, onLate: late } }, h(Wait, { label: 'data', state: false })))
  runFrames(4, 16)
  expect(late).not.toHaveBeenCalled()
  setVisibility('hidden')
  runFrames(1, 5000)
  setVisibility('visible')
  runFrames(1, 16)
  expect(late).not.toHaveBeenCalled()
  runFrames(1, 16)
  expect(late).toHaveBeenCalledTimes(1)
  runFrames(20, 16)
  expect(late).toHaveBeenCalledTimes(1)
  expect(loaded).not.toHaveBeenCalled()
  render(h(Loading, { onLoaded: loaded, late: { afterMs: 100, onLate: late } }, h(Wait, { label: 'data', state: true })))
  runFrames(3)
  expect(loaded).toHaveBeenCalledTimes(1)
})

it('sends the late notice at its stated time in real time when frames run slowly', () => {
  const late = vi.fn<(report: LoadingReport) => void>()
  render(h(Loading, { late: { afterMs: 4000, onLate: late } }, h(Wait, { label: 'data', state: false })))
  runFrames(7, 500)
  expect(late).not.toHaveBeenCalled()
  runFrames(2, 500)
  expect(late).toHaveBeenCalledTimes(1)
  expect(late.mock.calls[0]?.[0].visibleMs).toBeGreaterThanOrEqual(4000)
  expect(late.mock.calls[0]?.[0].visibleMs).toBeLessThan(5000)
})

it('does not count a hidden interval toward the late notice', () => {
  const late = vi.fn()
  render(h(Loading, { late: { afterMs: 4000, onLate: late } }, h(Wait, { label: 'data', state: false })))
  runFrames(3, 500)
  setVisibility('hidden')
  runFrames(1, 60_000)
  setVisibility('visible')
  runFrames(2, 500)
  expect(late).not.toHaveBeenCalled()
  runFrames(4, 500)
  expect(late).not.toHaveBeenCalled()
  runFrames(1, 500)
  expect(late).toHaveBeenCalledTimes(1)
})

it('does not count the hidden time after a frame that ran while hidden', () => {
  const late = vi.fn()
  render(h(Loading, { late: { afterMs: 4000, onLate: late } }, h(Wait, { label: 'data', state: false })))
  runFrames(3, 500)
  setVisibility('hidden')
  runFrames(1, 500)
  clock += 60_000
  setVisibility('visible')
  runFrames(2, 500)
  expect(late).not.toHaveBeenCalled()
})

it('holds its late notice until each nested boundary still loading has sent its own, then sends it a frame later', () => {
  const notices: string[] = []
  const outer = (scene: ReactNode) =>
    h(Loading, { late: { afterMs: 100, onLate: () => notices.push('outer') } }, h(Wait, { label: 'scene code', state: false }), scene)
  render(outer(null))
  runFrames(2)
  render(outer(h(Loading, null, h(Loading, { late: { afterMs: 200, onLate: () => notices.push('scene') } }, h(Wait, { label: 'scene', state: false })))))
  runFrames(12)
  expect(notices).toEqual([])
  for (let frame = 0; frame < 10 && notices.length === 0; frame++) runFrames(1)
  expect(notices).toEqual(['scene'])
  runFrames(1)
  expect(notices).toEqual(['scene', 'outer'])
  runFrames(20)
  expect(notices).toEqual(['scene', 'outer'])
})

it('holds its late notice while a held pending waits past 10 s, checking no frame, then for the late notice of the content that replaces it', () => {
  const notices: string[] = []
  const outer = (scene: ReactNode) => h(Loading, { late: { afterMs: 100, onLate: () => notices.push('outer') } }, scene)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  render(outer(h(LoadingPending, { label: 'scene code', holdLate: true })))
  runFrames(700)
  expect(notices).toEqual([])
  expect(frames.size).toBe(0)
  render(outer(h(Loading, { late: { afterMs: 200, onLate: () => notices.push('scene') } }, h(Wait, { label: 'scene', state: false }))))
  runFrames(12)
  expect(notices).toEqual([])
  for (let frame = 0; frame < 10 && notices.length === 0; frame++) runFrames(1)
  expect(notices).toEqual(['scene'])
  runFrames(1)
  expect(notices).toEqual(['scene', 'outer'])
})

it('waits one frame after a held pending leaves before sending its late notice', () => {
  const notices: string[] = []
  const outer = (scene: ReactNode) => h(Loading, { late: { afterMs: 100, onLate: () => notices.push('outer') } }, h(Wait, { label: 'page', state: false }), scene)
  render(outer(h(LoadingPending, { label: 'scene code', holdLate: true })))
  runFrames(20)
  render(outer(null))
  runFrames(1)
  expect(notices).toEqual([])
  runFrames(1)
  expect(notices).toEqual(['outer'])
})

it('holds its late notice while a held app wait waits, and sends it once the wait is done', () => {
  const notices: string[] = []
  function Gate({ open }: { open: boolean }) {
    useLoadingWait('route', open, { holdLate: true })
    return null
  }
  const outer = (open: boolean) => h(Loading, { late: { afterMs: 100, onLate: () => notices.push('outer') } }, h(Wait, { label: 'page', state: false }), h(Gate, { open }))
  render(outer(false))
  runFrames(20)
  expect(notices).toEqual([])
  render(outer(true))
  runFrames(2)
  expect(notices).toEqual(['outer'])
})

it('sends its late notice at its deadline past a pending that does not hold it', () => {
  const notices: string[] = []
  render(h(Loading, { late: { afterMs: 100, onLate: () => notices.push('outer') } }, h(LoadingPending, { label: 'light' })))
  runFrames(8)
  expect(notices).toEqual(['outer'])
})

it('keeps checking past 10 s for a nested late notice, and never sends in the same frame as it', () => {
  const notices: string[] = []
  render(
    h(
      Loading,
      { late: { afterMs: 100, onLate: () => notices.push('outer') } },
      h(Loading, { late: { afterMs: 12_000, onLate: () => notices.push('scene') } }, h(Wait, { label: 'scene', state: false })),
    ),
  )
  runFrames(320, 34)
  expect(notices).toEqual([])
  for (let frame = 0; frame < 200 && notices.length === 0; frame++) runFrames(1, 34)
  expect(notices).toEqual(['scene'])
  runFrames(1, 34)
  expect(notices).toEqual(['scene', 'outer'])
})

it('does not hold its late notice for a nested boundary that has loaded', () => {
  const notices: string[] = []
  render(
    h(
      Loading,
      { late: { afterMs: 100, onLate: () => notices.push('outer') } },
      h(Wait, { label: 'data', state: false }),
      h(Loading, { late: { afterMs: 10_000, onLate: () => notices.push('scene') } }, h(Wait, { label: 'scene', state: true })),
    ),
  )
  runFrames(7)
  expect(notices).toEqual([])
  runFrames(1)
  expect(notices).toEqual(['outer'])
})

it('sends no late notice on a frame where nothing blocks', () => {
  const loaded = vi.fn()
  const late = vi.fn()
  render(h(Loading, { onLoaded: loaded, late: { afterMs: 0, onLate: late } }, h(Wait, { label: 'data', state: true })))
  runFrames(3)
  expect(loaded).toHaveBeenCalledTimes(1)
  expect(late).not.toHaveBeenCalled()
})

it('stops checking every frame once its late notice is sent', () => {
  const late = vi.fn()
  render(h(Loading, { late: { afterMs: 100, onLate: late } }, h(Wait, { label: 'data', state: false })))
  for (let frame = 0; frame < 20 && late.mock.calls.length === 0; frame++) runFrames(1)
  expect(late).toHaveBeenCalledTimes(1)
  runFrames(1)
  expect(frames.size).toBe(0)
})

it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])('treats a late deadline of %s as none, so it holds no enclosing notice', (afterMs) => {
  const notices: string[] = []
  render(
    h(
      Loading,
      { late: { afterMs: 100, onLate: () => notices.push('outer') } },
      h(Loading, { late: { afterMs, onLate: () => notices.push('scene') } }, h(Wait, { label: 'scene', state: false })),
    ),
  )
  runFrames(20)
  expect(notices).toEqual(['outer'])
})

it('holds on an error until the wait changes', () => {
  const loaded = vi.fn()
  render(h(Loading, { onLoaded: loaded }, h(Wait, { label: 'data', state: new Error('fetch failed') })))
  runFrames(5)
  expect(loaded).not.toHaveBeenCalled()
  render(h(Loading, { onLoaded: loaded }, h(Wait, { label: 'data', state: true })))
  runFrames(3)
  expect(loaded).toHaveBeenCalledTimes(1)
})

it('waits for a nested boundary unless it is independent', () => {
  const outer = vi.fn()
  const tree = (independent: boolean, ready: boolean) =>
    h(Loading, { onLoaded: outer }, h(Loading, { independent }, h(Wait, { label: 'inner', state: ready })))
  render(tree(false, false))
  runFrames(5)
  expect(outer).not.toHaveBeenCalled()
  render(tree(false, true))
  runFrames(5)
  expect(outer).toHaveBeenCalledTimes(1)
  act(() => root?.unmount())
  root = null
  const independentOuter = vi.fn()
  render(h(Loading, { onLoaded: independentOuter }, h(Loading, { independent: true }, h(Wait, { label: 'inner', state: false }))))
  runFrames(5)
  expect(independentOuter).toHaveBeenCalledTimes(1)
})

it('publishes the waiting entries and then the loaded status', () => {
  const seen: LoadingStatus[] = []
  function Status() {
    seen.push(useLoadingStatus())
    return null
  }
  render(h(Loading, null, h(Status), h(Wait, { label: 'data', state: false })))
  runFrames(2)
  expect(seen.at(-1)).toEqual({ status: 'waiting', entries: [{ kind: 'wait', label: 'data', status: 'waiting', waitingFor: 'app' }] })
  render(h(Loading, null, h(Status), h(Wait, { label: 'data', state: true })))
  runFrames(3)
  expect(seen.at(-1)?.status).toBe('loaded')
})

function ScenePanel({ store }: { store: SurfaceStore }) {
  useSceneSurfaceLoading(store)
  return null
}

class CaptureContext { drawElementImage() {} }

function waitingPanel(name: string, inView: boolean): SurfaceStore {
  vi.stubGlobal('CanvasRenderingContext2D', CaptureContext)
  const store = createSurfaceStore(name)
  store.acquire(1)
  store.declarePresentation('canvas')
  store.request('canvas')
  store.registerPresenter('mesh')
  store.setPresenterInView('mesh', inView)
  return store
}

it('reports a SceneSurface whose owed presenters are all out of view as waiting for view, holds on it, and leaves it out of the 10 s warning', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const loaded = vi.fn()
  const seen: LoadingStatus[] = []
  function Status() {
    seen.push(useLoadingStatus())
    return null
  }
  const culled = waitingPanel('culled', false)
  const stuck = waitingPanel('stuck', true)
  render(h(Loading, { onLoaded: loaded }, h(Status), h(ScenePanel, { store: culled }), h(ScenePanel, { store: stuck })))
  runFrames(2)
  expect(seen.at(-1)?.entries).toEqual([
    { kind: 'scene-surface', label: 'culled', status: 'waiting', waitingFor: 'view' },
    { kind: 'scene-surface', label: 'stuck', status: 'waiting', waitingFor: 'presentation' },
  ])
  runFrames(700)
  expect(loaded).not.toHaveBeenCalled()
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn.mock.calls[0]?.[0]).toContain('"stuck"')
  expect(warn.mock.calls[0]?.[0]).not.toContain('"culled"')
})

it('prints no 10 s warning when every waiting entry waits for view', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  render(h(Loading, null, h(ScenePanel, { store: waitingPanel('culled', false) })))
  runFrames(700)
  expect(warn).not.toHaveBeenCalled()
})
