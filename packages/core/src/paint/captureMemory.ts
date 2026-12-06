// Capture canvas memory — where every capture canvas keeps its pixels,
// chosen once per page before the first capture draws.
//
// The law and its fault are on `CaptureCanvasMemory` below. Ownership: this
// module chooses the storage and hands out the context; each engine draws
// into it, and the shared source body (domTextureSource.ts) carries a raster
// across a re-cut through the same context.

/**
 * Where a capture canvas keeps its pixels. `'cpu'` is the 2D context's
 * `willReadFrequently` storage.
 *
 * On a software WebGPU adapter Chrome uploads a GPU-backed canvas by
 * reading it back through the GPU process, behind every frame still queued
 * there. One Genie upload blocked the page for 299–564 ms on a hosted Linux
 * runner, and the same upload from CPU storage took 0–6 ms (measured
 * 2026-10-09, Chrome 155, SwiftShader). On a GPU with shared memory the
 * GPU-backed upload is cheap: 0.1 ms against 3 ms for a 1200×800
 * canvas on an M4 Max. A context's storage is fixed at creation, so it's
 * chosen before a capture canvas draws.
 *
 * Checked at first capture before `SurfaceCanvas` requests its adapter (Linux
 * container, Genie's four canvases beat the renderer by 120 ms, 2026-10-09).
 */
type CaptureCanvasMemory = 'gpu' | 'cpu'

let captureMemory: CaptureCanvasMemory | null = null
let choosing: Promise<void> | null = null

// Past this, captures take GPU storage (decisions.md #74). A Linux container's
// emulated adapter took 1.1 s (2026-10-09).
const ADAPTER_WAIT_MS = 3000

async function chooseCaptureMemory(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const gpu = globalThis.navigator?.gpu
    if (!gpu) {
      captureMemory = 'gpu'
      return
    }
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ADAPTER_WAIT_MS)
    })
    const adapter = await Promise.race([gpu.requestAdapter().catch(() => null), timeout])
    captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'
  } catch {
    captureMemory = 'gpu'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Settles once capture storage is chosen, starting the choice if nothing has
 * asked yet. Null when the choice is already made.
 */
export function captureMemoryChosen(): Promise<void> | null {
  choosing ??= chooseCaptureMemory()
  return captureMemory ? null : choosing
}

/**
 * The capture canvas's 2D context. Every engine reaches its canvas through
 * this, so the first call is the one that fixes the storage. Null until
 * `captureMemoryChosen()` has settled.
 */
export function captureContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  if (captureMemoryChosen()) return null
  return canvas.getContext('2d', captureMemory === 'cpu' ? { willReadFrequently: true } : undefined)
}
