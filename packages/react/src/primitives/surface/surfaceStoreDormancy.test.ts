// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSurfaceStore } from './surfaceHandle'
import { resetSurfaceHosts } from './surfaceHostRegistry'

beforeEach(() => {
  class WithDrawElementImage { drawElementImage() {} }
  vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
})

afterEach(() => {
  resetSurfaceHosts()
  vi.unstubAllGlobals()
})

describe('dormant preparation and renderer loss', () => {
  it('refuses with material-unavailable while a presenter reports a material that cannot be built', () => {
    const store = createSurfaceStore()
    store.acquire(1); store.declarePresentation('canvas')
    store.request('canvas')
    const release = store.registerPresenter('left')
    store.setPresenterMaterialFailed('left', true)
    expect(store.getStatus()).toMatchObject({ supported: false, reason: 'material-unavailable' })
    store.setPresenterMaterialFailed('left', false)
    expect(store.getStatus()).toMatchObject({ supported: true, reason: null })
    store.setPresenterMaterialFailed('left', true)
    release()
    expect(store.getStatus().reason).toBe(null)
  })

  it('ends the lift while a presenter material has failed, and lifts again once it recovers', () => {
    const store = createSurfaceStore()
    store.declarePresentation('page'); store.declarePresentation('canvas')
    store.acquire(1)
    store.registerPresenter('left')
    store.request('canvas')
    store.tick(500)
    expect(store.getStatus()).toMatchObject({ presentation: 'page', isTransitioning: true })
    store.setPresenterMaterialFailed('left', true)
    store.tick(500)
    expect(store.getStatus()).toMatchObject({ presentation: 'page', isTransitioning: false })
    expect(store.canvasPresents()).toBe(false)
    store.setPresenterMaterialFailed('left', false)
    store.tick(16)
    expect(store.getStatus()).toMatchObject({ presentation: 'page', isTransitioning: true, waitingFor: 'preparing' })
  })

  it('names no missing evidence that only an out-of-view presenter owes', () => {
    const store = createSurfaceStore()
    store.acquire(1); store.declarePresentation('canvas')
    store.request('canvas')
    store.registerPresenter('left')
    store.registerPresenter('right')
    store.setPresenterInView('left', false)
    // 'right' is in view and unproven, so the wait is still the scene's fault.
    expect(store.preparationWait()).toBe('a usable source frame and preparation draw')
    expect(store.awaitsView()).toBe(false)
    store.setPresenterInView('right', false)
    expect(store.preparationWait()).toBe(null)
    expect(store.awaitsView()).toBe(true)
    store.setPresenterInView('right', true)
    expect(store.preparationWait()).toBe('a usable source frame and preparation draw')
    expect(store.awaitsView()).toBe(false)
    // Proven presenters owe nothing, so only the out-of-view one is left.
    store.prove('right', store.readinessLifetime(), store.epoch())
    expect(store.preparationWait()).toBe(null)
    expect(store.awaitsView()).toBe(true)
  })

  it('sleeps while no presenter can supply evidence, and wakes on proof', () => {
    const store = createSurfaceStore()
    store.acquire(1); store.declarePresentation('page'); store.declarePresentation('canvas')
    store.request('canvas')
    store.tick(500)
    expect(store.hasProtocolWork()).toBe(false)
    expect(store.canvasPresents()).toBe(false)
    expect(store.getState().presented).toBe('page')
    expect(store.preparationWait()).toBe('a scene presenter')
    store.registerPresenter('late')
    expect(store.preparationWait()).toBe('a usable source frame and preparation draw')
    store.prove('late', store.readinessLifetime(), store.epoch())
    expect(store.hasProtocolWork()).toBe(true)
    store.tick(16); store.present('late', store.epoch())
    expect(store.getState().presented).toBe('canvas')
    store.setRendererAvailable(false)
    expect(store.getState().presented).toBe('page')
    expect(store.canvasMounted()).toBe(false)
    expect(store.hasProtocolWork()).toBe(false)
    store.setRendererAvailable(true)
    expect(store.getState().ready).toBe(false)
    expect(store.getState().presented).toBe('page')
  })
})
