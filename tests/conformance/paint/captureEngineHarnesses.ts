import { vi } from 'vitest'
import {
  createRasterizedSource,
  htmlInCanvasEngine,
  type RasterImage,
  type CaptureClock,
  type CaptureEngine,
  type DomTextureSource,
} from '@munari/core'

// ── the two harnesses ────────────────────────────────────────────────────

interface StubCanvas extends HTMLCanvasElement {
  layoutSubtree: boolean
  onpaint: (() => void) | null
  requestPaint: () => void
}

/** One engine, plus the hand-cranking its driver needs. */
export interface EngineHarness {
  readonly engine: CaptureEngine
  /** Paints the engine has been ASKED for since birth. */
  asked(): number
  /** Deliver every paint the engine is waiting on. */
  deliver(source: DomTextureSource): Promise<void>
  install(): void
  uninstall(): void
}

function nativeHarness(): EngineHarness {
  let asked = 0
  let restoreContext = () => {}
  return {
    engine: htmlInCanvasEngine,
    asked: () => asked,
    deliver: async (source) => {
      // SAFETY: `install` puts the HTML-in-canvas methods and properties on the canvas prototype, so
      // every canvas this harness makes carries `onpaint`, and this engine's
      // host IS its canvas.
      const host = source.host as StubCanvas
      host.onpaint?.()
    },
    install() {
      asked = 0
      // happy-dom does not define `CanvasRenderingContext2D` as a global at
      // all — which is why the probe asks whether the name is declared before
      // it reads the value.
      class Ctx2D {
        drawElementImage() {}
        setTransform() {}
        clearRect() {}
      }
      vi.stubGlobal('CanvasRenderingContext2D', Ctx2D)
      // SAFETY: the three writes below are what MAKE the prototype a
      // StubCanvas. happy-dom ships none of the HTML-in-canvas methods and properties, so this names
      // the shape the harness is about to install rather than one it found.
      const proto = HTMLCanvasElement.prototype as StubCanvas
      proto.layoutSubtree = false
      proto.onpaint = null
      proto.requestPaint = function () {
        asked++
      }
      const real = HTMLCanvasElement.prototype.getContext
      // SAFETY: the real `getContext` is overloaded across every context id
      // and answers each with a different class. This one answers '2d' with
      // the three members the paint path calls, and every other id with null.
      HTMLCanvasElement.prototype.getContext = ((id: string) =>
        id === '2d' ? new Ctx2D() : null) as typeof real
      restoreContext = () => {
        HTMLCanvasElement.prototype.getContext = real
      }
    },
    uninstall() {
      restoreContext()
      vi.unstubAllGlobals()
    },
  }
}

/**
 * A clock the test turns by hand.
 *
 * The rasterized source leaves a gap between captures, so "let the engine
 * finish" now means draining the microtask queue AND letting that gap pass.
 * Real timers would make every assertion below a race; this makes the pause
 * a value the test sets. `pending` is what the source asked to wait, which is
 * how the gap's length is pinned without the constant leaving the module.
 */
export function handCranked() {
  let now = 0
  const waits: { at: number; ms: number; run: () => void }[] = []
  const clock: CaptureClock = {
    now: () => now,
    wait: (run, ms) => {
      const entry = { at: now + ms, ms, run }
      waits.push(entry)
      return () => {
        const at = waits.indexOf(entry)
        if (at >= 0) waits.splice(at, 1)
      }
    },
    afterFrame: (run) => {
      let isCancelled = false
      queueMicrotask(() => { if (!isCancelled) run() })
      return () => { isCancelled = true }
    },
  }
  return {
    clock,
    /** What the source last asked to wait, in ms. */
    pending: () => waits.at(-1)?.ms,
    armed: () => waits.length,
    /** Pass `ms` of wall clock and run whatever came due. */
    pass(ms: number) {
      now += ms
      for (const entry of [...waits]) {
        if (entry.at > now) continue
        waits.splice(waits.indexOf(entry), 1)
        entry.run()
      }
    },
  }
}

// Longer than the gap the source leaves between captures, so passing it
// releases a waiting capture whatever the gap is set to.
export const PAST_THE_GAP_MS = 1000

/**
 * Put a 2D context that accepts a raster behind every `getContext('2d')`, and
 * hand back the undo. happy-dom has none, and the rasterized source fails a
 * capture it cannot draw.
 */
export function installRasterContext(onDraw: () => void = () => {}, onFill: () => void = () => {}): () => void {
  const real = HTMLCanvasElement.prototype.getContext
  const context = { drawImage: onDraw, setTransform() {}, clearRect() {}, fillRect: onFill }
  // SAFETY: the real `getContext` is overloaded across every context id and
  // answers each with a different class. This one answers '2d' with the members
  // the raster and caret draws call, and every other id with null.
  HTMLCanvasElement.prototype.getContext = ((id: string) =>
    id === '2d' ? context : null) as typeof real
  return () => {
    HTMLCanvasElement.prototype.getContext = real
  }
}

function rasterizedHarness(): EngineHarness {
  let asked = 0
  let restoreContext = () => {}
  const time = handCranked()
  const engine: CaptureEngine = {
    name: 'snapdom',
    native: false,
    honorsSurfaceLive: false,
    available: () => 'document' in globalThis,
    createSource: (content, width, height, options) =>
      createRasterizedSource(
        () => {
          asked++
          return Promise.resolve(document.createElement('canvas'))
        },
        'snapdom',
        content,
        width,
        height,
        options,
        time.clock,
      ),
    refusal: 'fake-raster needs a document',
  }
  return {
    engine,
    asked: () => asked,
    // The source batches requests to a microtask, answers from a resolved
    // promise, and leaves a gap before the next capture. So "let the engine
    // finish" is: drain, pass the gap, drain again — twice over, because a
    // capture released by the gap can itself owe a follow-up.
    deliver: async () => {
      for (let round = 0; round < 2; round++) {
        for (let i = 0; i < 4; i++) await Promise.resolve()
        time.pass(PAST_THE_GAP_MS)
        for (let i = 0; i < 4; i++) await Promise.resolve()
      }
    },
    install() {
      asked = 0
      restoreContext = installRasterContext()
    },
    uninstall() {
      restoreContext()
    },
  }
}

export const HARNESSES: readonly [string, () => EngineHarness][] = [
  ['html-in-canvas', nativeHarness],
  ['rasterized', rasterizedHarness],
]

/** A rasterizer whose answers the test hands over one at a time. */
export function deferredRaster() {
  const calls: { resolve: () => void; reject: (why: Error) => void }[] = []
  const rasterize = () =>
    new Promise<RasterImage>((resolve, reject) => {
      calls.push({
        resolve: () => resolve(document.createElement('canvas')),
        reject,
      })
    })
  return { calls, rasterize }
}
