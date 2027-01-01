// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSurfaceStore } from './surfaceHandle'
import type { SurfacePartPublication, SurfaceSourceRuntime } from './surfaceSourceRuntime'

beforeEach(() => {
  class WithDrawElementImage { drawElementImage() {} }
  vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the freeze signal', () => {
  const lifting = (live: boolean) => {
    const store = createSurfaceStore()
    const seen: boolean[] = []
    store.acquire(1); store.declarePresentation('page'); store.declarePresentation('canvas')
    store.setCallbacks({ onFreezeChange: (frozen) => seen.push(frozen) })
    store.publishPart('panel', { id: 'panel', runtime: null, live, size: [200, 100], captureRoot: document.createElement('div'), pageRoot: null })
    return { store, seen }
  }

  it('freezes when a lift is asked for and thaws when the page has the content again', () => {
    const { store, seen } = lifting(false)
    store.request('canvas')
    expect(store.getState().presented).toBe('page')
    expect(store.isFrozen()).toBe(true)
    store.request('page')
    for (let frame = 0; frame < 100; frame++) store.tick(16)
    expect(store.isFrozen()).toBe(false)
    expect(seen).toEqual([true, false])
  })

  it('freezes live content from the lift until its first scene frame', () => {
    const { store, seen } = lifting(true)
    store.expectPart('panel')
    store.registerPartPresenter('panel')
    store.registerPresenter('panel')
    store.prove('panel', store.readinessLifetime(), store.epoch())
    store.request('canvas')
    expect(store.isFrozen()).toBe(true)
    store.tick(16)
    store.present('panel', store.epoch())
    expect(store.getState().presented).toBe('canvas')
    expect(store.isFrozen()).toBe(false)
    expect(seen).toEqual([true, false])
  })

  it('keeps the ramp at 0 while the landing law withholds the Surface in gl', () => {
    const { store } = lifting(true)
    store.expectPart('panel')
    store.registerPartPresenter('panel')
    store.registerPresenter('panel')
    store.prove('panel', store.readinessLifetime(), store.epoch())
    store.request('canvas')
    store.tick(16)
    store.tick(16, true)
    expect(store.motionProgress()).toBe(0)
    store.tick(16, false)
    expect(store.motionProgress()).toBe(1)
  })

  it('pauses before capture and preserves each part’s requested read across peer replacement', () => {
    const store = createSurfaceStore()
    store.acquire(1)
    store.declarePresentation('page')
    store.declarePresentation('canvas')
    const uploads = new Map([['left', 4], ['right', 8]])
    const events: string[] = []
    let paused = false
    store.setCallbacks({ onFreezeChange: frozen => { paused = frozen; events.push(frozen ? 'freeze' : 'thaw') } })
    const publishSource = (id: string) => {
      const capture: Pick<SurfaceSourceRuntime, 'nextRead' | 'uploadedRead' | 'repaint'> = {
        nextRead: () => uploads.get(id)! + 1,
        uploadedRead: () => uploads.get(id)!,
        repaint: () => { expect(paused).toBe(true); events.push(`capture ${id}`) },
      }
      // SAFETY: the store reads only capture ordering and the repaint request.
      const runtime = capture as SurfaceSourceRuntime
      return store.publishPart(id, { id, runtime, live: false, size: [100, 80], captureRoot: document.createElement('div'), pageRoot: null })
    }
    publishSource('left')
    const releaseRight = publishSource('right')
    for (const id of uploads.keys()) {
      store.expectPart(id)
      store.registerPartPresenter(id)
      store.registerPresenter(id)
      store.prove(id, store.readinessLifetime(), store.epoch())
    }
    const presentBoth = () => {
      store.tick(16)
      store.present('left', store.epoch())
      store.present('right', store.epoch())
    }
    store.request('canvas')
    expect(events).toEqual(['freeze', 'capture left', 'capture right'])
    presentBoth()
    expect(store.getState().presented).toBe('page')
    uploads.set('left', 5)
    presentBoth()
    expect(store.getState().presented).toBe('page')
    uploads.set('right', 9)
    presentBoth()
    expect(store.getState().presented).toBe('canvas')
    expect(paused).toBe(true)
    store.request('page')
    store.tick(16)
    expect(store.getState().presented).toBe('page')
    expect(paused).toBe(false)
    expect(events.at(-1)).toBe('thaw')

    store.request('canvas')
    presentBoth()
    expect(store.getState().presented).toBe('page')
    releaseRight()
    store.replaceSource('right')
    uploads.set('right', 1)
    publishSource('right')
    for (const id of uploads.keys()) store.prove(id, store.readinessLifetime(), store.epoch())
    presentBoth()
    expect(store.getState().ready).toBe(true)
    expect(store.getState().presented).toBe('page')
    uploads.set('left', 6)
    presentBoth()
    expect(store.getState().presented).toBe('canvas')
  })

  it('enabling live after the scene presents releases that part’s held animations while its peers remain paused', () => {
    const store = createSurfaceStore()
    store.acquire(1)
    store.declarePresentation('page')
    store.declarePresentation('canvas')
    const part = (id: string) => {
      const animation = {
        playState: 'running',
        pause() { this.playState = 'paused' },
        play() { this.playState = 'running' },
      }
      const captureRoot = document.createElement('div')
      Object.defineProperty(captureRoot, 'getAnimations', { value: () => [animation] })
      const publication: SurfacePartPublication = { id, runtime: null, live: false, size: [100, 80], captureRoot, pageRoot: null }
      return { animation, publication, release: store.publishPart(id, publication) }
    }
    const left = part('left'), right = part('right')
    for (const id of ['left', 'right']) {
      store.expectPart(id)
      store.registerPartPresenter(id)
      store.registerPresenter(id)
      store.prove(id, store.readinessLifetime(), store.epoch())
    }
    store.request('canvas')
    store.tick(16)
    store.present('left', store.epoch())
    store.present('right', store.epoch())
    expect([left.animation.playState, right.animation.playState, store.isFrozen(), store.getState().presented]).toEqual(['paused', 'paused', true, 'canvas'])
    left.release()
    store.publishPart('left', { ...left.publication, live: true })
    expect.soft([left.animation.playState, right.animation.playState, store.isFrozen()]).toEqual(['running', 'paused', true])
    right.release()
    store.publishPart('right', { ...right.publication, live: true })
    expect([left.animation.playState, right.animation.playState, store.isFrozen()]).toEqual(['running', 'running', false])
  })
})
