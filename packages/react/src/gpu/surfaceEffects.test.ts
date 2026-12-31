import { crossingAtRest, type CrossingPhase } from '@munari/core'
import { describe, expect, it, vi } from 'vitest'
import { effectCode } from './customEffectDraw'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import type { MaterialManifest } from './manifestShape'
import type { EffectFrame, EffectKind, EffectRuntime, SurfaceEffect } from './surfaceEffect'
import { cardEffects, effectsLetShow, syncEffects } from './surfaceEffects'
import { createSurfaceGpuState } from './surfaceResources'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { GpuMaterial } from './webgpu'

const card = asGpu<GpuMaterial>({ isReady: () => true })

function effect(name: string, runtime: Partial<EffectRuntime<unknown>> | null, isDue = true): SurfaceEffect & { load(): void } {
  let isLoaded = isDue
  const code = runtime && { createEffect: () => asGpu<EffectRuntime<unknown>>({ isSettled: () => true, update() {}, dispose() {}, ...runtime }) }
  const load = asGpu<EffectKind<unknown>['load']>(Object.assign(() => (isLoaded ? code : null), { failed: () => false }))
  return { kind: { binding: 'gpu', name, needsKeyLight: false, load }, options: {}, load: () => { isLoaded = true } }
}

function surfaceWith(effects: readonly SurfaceEffect[], phase: CrossingPhase = 'lifting') {
  const state = { phase, activeInScene: phase !== 'landing', toScene: phase !== 'landing', effects }
  const surface = asGpu<SurfaceRuntime<unknown>>({
    gpu: createSurfaceGpuState(),
    get crossing() { return { ...crossingAtRest(), phase: state.phase } },
    get props() { return asGpu<SurfaceRuntime<unknown>['props']>({ drawInScene: true, effects: state.effects }) },
    headedToScene: () => state.toScene,
    source: asGpu<NonNullable<SurfaceRuntime<unknown>['source']>>({}),
    inputs: asGpu<SurfaceRuntime<unknown>['inputs']>({
      get activeInScene() { return state.activeInScene },
      host: asGpu<SurfaceRuntime<unknown>['inputs']['host']>({ renderer: stubRenderer().renderer, lighting: undefined, invalidate() {} }),
    }),
  })
  return { state, surface, sync: () => syncEffects(surface, () => {}) }
}

const names = (surface: SurfaceRuntime<unknown>) => [...surface.gpu.effects.keys()].map(({ name }) => name)

describe('the wait for an effect', () => {
  it('ends after 500 ms, for each material on its own', () => {
    const { surface, sync } = surfaceWith([effect('hangs', null)])
    sync()
    expect(effectsLetShow(surface, card, 1000)).toBe(false)
    expect(effectsLetShow(surface, card, 1499)).toBe(false)
    expect(effectsLetShow(surface, card, 1500)).toBe(true)
    expect(effectsLetShow(surface, asGpu<GpuMaterial>({ isReady: () => true }), 1500)).toBe(false)
  })

  it('starts once the material itself is built', () => {
    let isBuilt = false
    const slow = asGpu<GpuMaterial>({ isReady: () => isBuilt })
    const { surface, sync } = surfaceWith([effect('hangs', null)])
    sync()
    expect(effectsLetShow(surface, slow, 0)).toBe(false)
    expect(effectsLetShow(surface, slow, 900)).toBe(false)
    isBuilt = true
    expect(effectsLetShow(surface, slow, 1000)).toBe(false)
    expect(effectsLetShow(surface, slow, 1500)).toBe(true)
  })

  it('tells an effect that was not ready in time that it is late, and one that was that it is not', () => {
    const late = vi.fn()
    const ready = vi.fn()
    const { surface, sync } = surfaceWith([effect('slow', { isSettled: () => false, setLate: late }), effect('ready', { setLate: ready })])
    sync()
    effectsLetShow(surface, card, 0)
    expect(late).toHaveBeenLastCalledWith(false)
    effectsLetShow(surface, card, 500)
    expect(late).toHaveBeenLastCalledWith(true)
    expect(ready).toHaveBeenLastCalledWith(false)
  })
})

describe('a landing card', () => {
  it('keeps the effects it draws when the render that lands it drops them, and frees them once it lifts again', () => {
    const dispose = vi.fn()
    const { state, surface, sync } = surfaceWith([effect('light', { dispose })], 'gl')
    sync()
    Object.assign(state, { activeInScene: false, effects: [effect('new', {})] })
    sync()
    expect(names(surface)).toEqual(['light'])
    Object.assign(state, { toScene: false })
    sync()
    expect(names(surface)).toEqual(['light'])
    expect(cardEffects(surface).map(({ kind }) => kind.name)).toEqual(['light'])
    Object.assign(state, { activeInScene: true, toScene: true })
    sync()
    expect(names(surface)).toEqual(['new'])
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})

it('draws effects in the order of the list, whichever loads first', () => {
  const [first, second] = [effect('first', {}, false), effect('second', {})]
  const { surface, sync } = surfaceWith([first, second])
  sync()
  first.load()
  sync()
  expect(names(surface)).toEqual(['first', 'second'])
})

describe('an effect of the page', () => {
  const manifest = asGpu<MaterialManifest<object>>({ version: 4, name: 'ring', wgsl: '', sampleViewFormat: 'rgba8unorm', attributes: [], customUniforms: { byteSize: 16, initial: {}, pack() {} } })
  const frame = (nowMs: number, element: SurfaceRuntime<unknown>['props']['size'] = [200, 120]) => asGpu<EffectFrame<unknown>>({
    tick: asGpu<EffectFrame<unknown>['tick']>({
      frame: asGpu<EffectFrame<unknown>['tick']['frame']>({ nowMs, elapsedMs: nowMs }),
      surface: asGpu<SurfaceRuntime<unknown>>({
        props: asGpu<SurfaceRuntime<unknown>['props']>({ size: element }), pageHeld: false, headedToScene: () => true, crossing: { ...crossingAtRest(), phase: 'gl', ramp: 1 },
        gpu: Object.assign(createSurfaceGpuState(), { geometryParameters: [200, 120, 1, 1, 0, 0] }),
      }),
    }),
    card: asGpu<EffectFrame<unknown>['card']>({ colorWrite: true }),
    material: card,
    pose: asGpu<EffectFrame<unknown>['pose']>({ z: 0 }),
  })

  it('is dropped and reported once when its uniforms throw', async () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const cause = new Error('no such option')
    const uniforms = vi.fn((): object => { throw cause })
    const code = effectCode({ name: 'ring', stage: 'behind', reach: 14, material: async () => manifest, uniforms }, manifest)
    const runtime = code.createEffect({ renderer: stubRenderer().renderer, changed() {}, redraw() {} }, {})
    await vi.waitFor(() => expect(runtime.isSettled(card)).toBe(true))
    for (const nowMs of [0, 16, 32, 48]) expect(runtime.draws(frame(nowMs))).toBeNull()
    await vi.waitFor(() => expect(report).toHaveBeenCalled())
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]?.[0]).toMatchObject({ cause })
    expect(uniforms).toHaveBeenCalledTimes(1)
    expect([runtime.reach, runtime.isMoving?.(), runtime.holdsLanding?.(48)]).toEqual([0, false, false])
    vi.unstubAllGlobals()
  })

  it('is dropped and reported when its manifest makes no material', async () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const broken = Object.assign({}, manifest, { customUniforms: { byteSize: 16, initial: {}, pack() { throw new Error('no such uniform') } } })
    const runtime = effectCode({ name: 'ring', stage: 'behind', material: async () => broken }, broken).createEffect({ renderer: stubRenderer().renderer, changed() {}, redraw() {} }, {})
    expect([runtime.isSettled(card), runtime.draws(frame(0))]).toEqual([true, null])
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1))
    vi.unstubAllGlobals()
  })

  it('reaches as far as its options say', () => {
    const code = effectCode({ name: 'ring', stage: 'behind', reach: ({ width }: { width: number }) => width + 6, material: async () => manifest }, manifest)
    const runtime = code.createEffect({ renderer: stubRenderer().renderer, changed() {}, redraw() {} }, { width: 8 })
    expect(runtime.reach).toBe(14)
    runtime.update({ width: 20 })
    expect(runtime.reach).toBe(26)
  })
})
