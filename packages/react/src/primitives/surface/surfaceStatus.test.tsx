// @vitest-environment happy-dom
// Intent survives fallback, and a Surface nothing presents reports no presentation.
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Surface } from '../Surface'
import { Surface as GpuSurface } from '../../gpu/Surface'
import { createSurface, createSurfaceStore, surfaceStoreOf } from './surfaceHandle'
import { resetSurfaceHosts } from './surfaceHostRegistry'
import type { SurfaceStatus } from './surfaceStatus'
import { readSurfaceFrameState } from './surfaceFrame'

beforeEach(() => vi.stubGlobal('CanvasRenderingContext2D', class Supported { drawElementImage() {} }))
afterEach(() => {
  vi.unstubAllGlobals()
  resetSurfaceHosts()
  document.body.innerHTML = ''
})

describe('retained Surface observations', () => {
  it('preserves author intent while the effective request remains on the page', () => {
    const store=createSurfaceStore()
    store.declarePresentation('page')
    store.setAuthorIntent(Symbol(),true,'unsupported-content')
    store.request('page')
    const status=store.getStatus(),frame=readSurfaceFrameState(store.handle)
    expect(status).toEqual({requestedInScene:true,presentation:'page',sceneReady:false,isTransitioning:false,supported:false,reason:'unsupported-content',waitingFor:null,engine:'html-in-canvas',copyBehind:false})
    expect(frame.requestedInScene).toBe(true)
    expect(frame.targetInScene).toBe(false)
    expect(frame.presentation).toBe('page')
  })

  it('keeps snapshots stable and ignores cleanup from an older intent owner', () => {
    const store=createSurfaceStore(),first=Symbol(),second=Symbol()
    store.setAuthorIntent(first,true,null)
    const before=store.getStatus()
    expect(store.getStatus()).toBe(before)
    store.setAuthorIntent(second,false,null)
    store.clearAuthorIntent(first)
    const after=store.getStatus()
    expect(after.requestedInScene).toBe(false)
    expect(after).not.toBe(before)
    store.setAuthorIntent(second,false,null)
    expect(store.getStatus()).toBe(after)
  })

  it('refuses capture and reports no engine when none can run here', () => {
    vi.unstubAllGlobals()
    const store=createSurfaceStore()
    store.setAuthorIntent(Symbol(),true,null)
    const status=store.getStatus()
    expect(status.supported).toBe(false)
    expect(status.engine).toBeNull()
    expect(status.reason).toBe('capture-unavailable')
  })

  it('reports absence explicitly', () => {
    const store=createSurfaceStore()
    expect(store.getStatus().presentation).toBeNull()
  })
})

interface StatusBinding {
  render(inScene: boolean): Promise<{ status(): SurfaceStatus | undefined; unmount(): Promise<void> }>
}

async function mount(element: ReactElement) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(element))
  return async () => { await act(async () => root.unmount()) }
}

const rootBinding: StatusBinding = {
  async render(inScene) {
    const handle = createSurface()
    const unmount = await mount(<Surface.Root surface={handle} inScene={inScene}><Surface.HTML size={[100, 40]}><div>Content</div></Surface.HTML></Surface.Root>)
    return { status: () => surfaceStoreOf(handle).getStatus(), unmount }
  },
}

const gpuBinding: StatusBinding = {
  async render(inScene) {
    const seen: SurfaceStatus[] = []
    const unmount = await mount(<GpuSurface inScene={inScene} size={[100, 40]} onStatusChange={status => seen.push(status)}><div>Content</div></GpuSurface>)
    return { status: () => seen.at(-1), unmount }
  },
}

describe.each([['root', rootBinding], ['/gpu', gpuBinding]] as const)('the %s Surface status', (_name, binding) => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  })

  it('waits for a canvas while asked into the scene with none mounted', async () => {
    const view = await binding.render(true)
    try {
      expect(view.status()).toMatchObject({ requestedInScene: true, presentation: 'page', supported: true, reason: null, waitingFor: 'canvas-missing', engine: 'html-in-canvas' })
    } finally { await view.unmount() }
  })

  it('refuses capture at rest when no engine can run here', async () => {
    vi.stubGlobal('CanvasRenderingContext2D', class Unsupported {})
    const view = await binding.render(false)
    try {
      expect(view.status()).toMatchObject({ requestedInScene: false, supported: false, reason: 'capture-unavailable', waitingFor: null, engine: null, sceneReady: false })
    } finally { await view.unmount() }
  })
})
