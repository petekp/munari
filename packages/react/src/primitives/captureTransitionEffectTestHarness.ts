// Test harness for capture transition runner and callback-boundary explorer.
//
// Shared fake capture engine, minimal TextureUploader, cover-draw renderer
// double, and clock/DOM helpers kept outside `*.test.ts` so the regression
// suite and explorer stay under the pre-commit file-size limit without
// importing `vitest` into a non-test module (`tests/boundary.test.ts`).

import type { CaptureEngine, DomPaintReceipt, DomTextureSource } from '@munari/core'
import { BufferGeometry, Camera, Material, Scene, Texture } from 'three'
import type { CaptureTransitionSnapshot, createCaptureTransitionRunner } from './captureTransitionEffect'

export interface FakeSourceHandle {
  readonly sourceId: number
  readonly size: readonly [number, number]
  readonly element: HTMLElement
  publish(): void
  fail(error: Error): void
  isDisposed(): boolean
}

export function makeFakeEngine(options: { drawTrailsPaint?: boolean; failCreate?: boolean } = {}) {
  let nextSourceId = 1
  const created: FakeSourceHandle[] = []
  const engine: CaptureEngine = {
    name: options.drawTrailsPaint ? 'html-in-canvas' : 'snapdom',
    native: Boolean(options.drawTrailsPaint),
    honorsSurfaceLive: Boolean(options.drawTrailsPaint),
    available: () => true,
    refusal: 'unavailable',
    createSource(content, width, height, sourceOptions) {
      if (options.failCreate) throw new Error('createSource failed')
      const sourceId = nextSourceId++
      const host = document.createElement('div')
      const element = content instanceof HTMLElement ? content : document.createElement('div')
      host.append(element)
      const listeners = new Set<(receipt: DomPaintReceipt) => void>()
      let generation = 0
      let receipt: DomPaintReceipt | null = null
      let disposed = false
      const publish = () => {
        if (disposed) return
        generation += 1
        const nextReceipt: DomPaintReceipt = {
          frame: { sourceId, generation },
          paintedSize: [width, height],
          anchors: { status: 'measured', boxes: {} },
          storeSize: [width, height],
          boxStore: [width, height],
          changesDuringPaint: 0,
          readAt: null,
          read: generation,
        }
        receipt = nextReceipt
        for (const listener of [...listeners]) listener(nextReceipt)
      }
      const fail = (error: Error) => {
        sourceOptions?.onError?.(error)
      }
      created.push({ sourceId, size: [width, height], element, publish, fail, isDisposed: () => disposed })
      const source: DomTextureSource = {
        sourceId,
        canvas: document.createElement('canvas'),
        host,
        element,
        drawTrailsPaint: Boolean(options.drawTrailsPaint),
        drawsBrowserPaint: Boolean(options.drawTrailsPaint),
        setHostPainted() {},
        repaint() {},
        setLive() {},
        hearInput: () => () => {},
        swapContent: (swap) => { swap(); return false },
        scale: () => 1,
        rasterScale: () => [1, 1],
        size: () => [width, height],
        boxStore: () => [width, height],
        paintPlacement: () => ({ origin: [0, 0], pitch: [1, 1], footprint: [1, 1] }),
        paintedSize: () => [width, height],
        currentPaint: () => receipt,
        nextRead: () => generation + 1,
        subscribePaint: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        subscribeRecut: () => () => {},
        setScale() {},
        setRasterScale() {},
        setSize: () => false,
        setPad: () => false,
        resettle() {},
        painted: () => receipt !== null,
        paintCount: () => generation,
        dispose() {
          disposed = true
          listeners.clear()
          element.remove()
          host.remove()
        },
      }
      return source
    },
  }
  return { engine, created }
}

export function makeUploader() {
  return {
    initTexture(texture: Texture) {
      texture.source.dataReady = true
      texture.onUpdate?.(texture)
    },
  }
}

export function makeCoverRenderer(opts: { offscreen?: boolean; callsDelta?: number; trianglesDelta?: number; overrideMaterial?: boolean; colorWrite?: boolean }) {
  const info = { render: { calls: 0, triangles: 0 } }
  const scene = new Scene()
  if (opts.overrideMaterial) scene.overrideMaterial = new Material()
  const material = new Material()
  material.colorWrite = opts.colorWrite ?? true
  const renderer = {
    info,
    getRenderTarget: () => (opts.offscreen ? {} : null),
  }
  const drive = (cover: ReturnType<typeof createCaptureTransitionRunner>['cover']) => {
    // SAFETY: cover callbacks inspect only getRenderTarget() and info.render on the renderer double.
    cover.onBeforeRender(renderer as Parameters<typeof cover.onBeforeRender>[0], scene, new Camera(), new BufferGeometry(), material)
    info.render.calls += opts.callsDelta ?? 0
    info.render.triangles += opts.trianglesDelta ?? 2
    // SAFETY: same minimal renderer double used by onBeforeRender above.
    cover.onAfterRender(renderer as Parameters<typeof cover.onAfterRender>[0], scene, new Camera(), new BufferGeometry(), material)
  }
  return { drive }
}

export function snapshot(label = 'snap'): CaptureTransitionSnapshot {
  const element = document.createElement('div')
  element.textContent = label
  return { element, size: [100, 50] }
}

export function connectedTarget() {
  const target = document.createElement('div')
  document.body.append(target)
  return target
}

export function flushRafs(rafQueue: FrameRequestCallback[]) {
  const batch = rafQueue.splice(0)
  for (const cb of batch) cb(performance.now())
}

export async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}
