// Decode color space — wide-gamut-aware 2D canvas decoding for frame comparisons.
//
// The law: frame comparison decodes PNGs in the requested color space when the
// browser supports it and falls back cleanly to sRGB otherwise, reporting the
// actual active color space so callers never mistake clipped sRGB pixels for
// Display P3 proof.
//
// Ownership: this module owns color-space negotiation and ImageData reads;
// compareFrames.mjs calls it during browser frame comparison.

export type FrameColorSpace = 'srgb' | 'display-p3'
export type RequestedColorSpace = FrameColorSpace | 'auto'

export const DEFAULT_FRAME_COLOR_SPACE: FrameColorSpace = 'srgb'

export interface ColorSpaceEnv {
  readonly matchMedia?: (query: string) => { readonly matches: boolean }
  readonly createCanvas?: () => HTMLCanvasElement
}

function defaultCreateCanvas(): HTMLCanvasElement {
  return document.createElement('canvas')
}

export function normalizeRequestedColorSpace(raw: string | undefined): RequestedColorSpace {
  if (raw === 'display-p3' || raw === 'auto') return raw
  return DEFAULT_FRAME_COLOR_SPACE
}

export interface DecodeContext {
  readonly context: CanvasRenderingContext2D
  readonly colorSpace: FrameColorSpace
}

/** Resolves `'auto'` to `'display-p3'` only when both the display gamut and 2D context support it. */
export function resolveDecodeColorSpace(
  requested: RequestedColorSpace = DEFAULT_FRAME_COLOR_SPACE,
  env: ColorSpaceEnv = {},
): FrameColorSpace {
  if (requested === 'srgb' || requested === 'display-p3') return requested
  const match = env.matchMedia ?? ('matchMedia' in globalThis ? globalThis.matchMedia : undefined)
  if (!match?.('(color-gamut: p3)').matches) return 'srgb'
  const createCanvas = env.createCanvas ?? ('document' in globalThis ? defaultCreateCanvas : undefined)
  if (!createCanvas) return 'srgb'
  try {
    const probe = createCanvas()
    probe.width = 1
    probe.height = 1
    const ctx = probe.getContext('2d', { colorSpace: 'display-p3' })
    const actual = ctx?.getContextAttributes?.().colorSpace
    return actual === 'display-p3' ? 'display-p3' : 'srgb'
  } catch {
    return 'srgb'
  }
}

/** Creates a 2D decode context in `colorSpace`, falling back to sRGB if unsupported. */
export function createDecodeContext(
  canvas: HTMLCanvasElement,
  colorSpace: FrameColorSpace,
): DecodeContext {
  if (colorSpace === 'display-p3') {
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'display-p3' })
      if (ctx) {
        const attrs = ctx.getContextAttributes?.()
        const actual: FrameColorSpace = attrs?.colorSpace === 'display-p3' ? 'display-p3' : 'srgb'
        return { context: ctx, colorSpace: actual }
      }
    } catch {
      // Fall through to sRGB context below.
    }
  }
  const fallback = canvas.getContext('2d', { willReadFrequently: true })
  if (!fallback) throw new Error('No 2D context to read a recorded image')
  return { context: fallback, colorSpace: 'srgb' }
}

/** Reads decoded pixels in `colorSpace`, falling back to default sRGB `getImageData`. */
export function readDecodePixels(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  colorSpace: FrameColorSpace,
): Uint8ClampedArray {
  if (colorSpace === 'display-p3') {
    try {
      return context.getImageData(x, y, width, height, { colorSpace: 'display-p3' }).data
    } catch {
      // Fall through to default sRGB readback below.
    }
  }
  return context.getImageData(x, y, width, height).data
}
