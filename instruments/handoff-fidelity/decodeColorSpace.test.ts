// Decode color space — checks P3 negotiation, fallback to sRGB, and that a
// wide-gamut delta clipped in sRGB stays visible in Display P3 readback.
import { describe, expect, it } from 'vitest'
import {
  createDecodeContext,
  normalizeRequestedColorSpace,
  readDecodePixels,
  resolveDecodeColorSpace,
} from './decodeColorSpace'

function asCanvas(partial: Partial<HTMLCanvasElement>): HTMLCanvasElement {
  // SAFETY: minimal test double implementing only width, height, and getContext.
  return partial as HTMLCanvasElement
}

function fakeCanvas(options: {
  readonly p3Supported?: boolean
  readonly throwOnP3?: boolean
  readonly p3Data?: Uint8ClampedArray
  readonly srgbData?: Uint8ClampedArray
}) {
  const calls: Array<{ kind: string; colorSpace?: string }> = []
  const srgbCtx = {
    getContextAttributes: () => ({ colorSpace: 'srgb' }),
    getImageData: (_x: number, _y: number, _w: number, _h: number, opts?: ImageDataSettings) => {
      calls.push({ kind: 'getImageData', colorSpace: opts?.colorSpace })
      return { data: options.srgbData ?? new Uint8ClampedArray([255, 0, 0, 255]) }
    },
  }
  const p3Ctx = {
    getContextAttributes: () => ({ colorSpace: 'display-p3' }),
    getImageData: (_x: number, _y: number, _w: number, _h: number, opts?: ImageDataSettings) => {
      calls.push({ kind: 'getImageData', colorSpace: opts?.colorSpace })
      if (opts?.colorSpace === 'display-p3' && options.throwOnP3) throw new Error('unsupported')
      return {
        data: opts?.colorSpace === 'display-p3'
          ? (options.p3Data ?? new Uint8ClampedArray([234, 51, 35, 255]))
          : (options.srgbData ?? new Uint8ClampedArray([255, 0, 0, 255])),
      }
    },
  }
  // SAFETY: test double implements only the 2D branch of getContext read by decodeColorSpace.
  const getContext = ((_id: string, attrs?: CanvasRenderingContext2DSettings) => {
    calls.push({ kind: 'getContext', colorSpace: attrs?.colorSpace })
    if (attrs?.colorSpace === 'display-p3') {
      if (options.throwOnP3) throw new Error('display-p3 not supported')
      return options.p3Supported ? p3Ctx : srgbCtx
    }
    return srgbCtx
  }) as HTMLCanvasElement['getContext']
  // SAFETY: test double matches the subset of HTMLCanvasElement read by decodeColorSpace.
  return { canvas: asCanvas({ width: 0, height: 0, getContext }), calls }
}

describe('decodeColorSpace', () => {
  it('normalizes requested color space values to srgb, display-p3, or auto', () => {
    expect(normalizeRequestedColorSpace(undefined)).toBe('srgb')
    expect(normalizeRequestedColorSpace('srgb')).toBe('srgb')
    expect(normalizeRequestedColorSpace('display-p3')).toBe('display-p3')
    expect(normalizeRequestedColorSpace('auto')).toBe('auto')
    expect(normalizeRequestedColorSpace('unknown-space')).toBe('srgb')
  })

  it('resolves auto to display-p3 only when both gamut and 2D context support it', () => {
    expect(resolveDecodeColorSpace('srgb')).toBe('srgb')
    expect(resolveDecodeColorSpace('display-p3')).toBe('display-p3')

    const supported = resolveDecodeColorSpace('auto', {
      matchMedia: () => ({ matches: true }),
      createCanvas: () => fakeCanvas({ p3Supported: true }).canvas,
    })
    expect(supported).toBe('display-p3')

    const srgbDisplay = resolveDecodeColorSpace('auto', {
      matchMedia: () => ({ matches: false }),
      createCanvas: () => fakeCanvas({ p3Supported: true }).canvas,
    })
    expect(srgbDisplay).toBe('srgb')

    const srgbContext = resolveDecodeColorSpace('auto', {
      matchMedia: () => ({ matches: true }),
      createCanvas: () => fakeCanvas({ p3Supported: false }).canvas,
    })
    expect(srgbContext).toBe('srgb')

    const throwingContext = resolveDecodeColorSpace('auto', {
      matchMedia: () => ({ matches: true }),
      createCanvas: () => fakeCanvas({ throwOnP3: true }).canvas,
    })
    expect(throwingContext).toBe('srgb')
  })

  it('preserves Display P3 out-of-sRGB-gamut channel differences and falls back cleanly when unsupported', () => {
    const p3Red = new Uint8ClampedArray([255, 0, 0, 255])
    const srgbClipped = new Uint8ClampedArray([255, 0, 0, 255])
    const p3NearRed = new Uint8ClampedArray([234, 51, 35, 255])

    const a = fakeCanvas({ p3Supported: true, p3Data: p3Red, srgbData: srgbClipped })
    const b = fakeCanvas({ p3Supported: true, p3Data: p3NearRed, srgbData: srgbClipped })

    const ctxA = createDecodeContext(a.canvas, 'display-p3')
    const ctxB = createDecodeContext(b.canvas, 'display-p3')
    expect(ctxA.colorSpace).toBe('display-p3')
    expect(ctxB.colorSpace).toBe('display-p3')

    const pixA = readDecodePixels(ctxA.context, 0, 0, 1, 1, ctxA.colorSpace)
    const pixB = readDecodePixels(ctxB.context, 0, 0, 1, 1, ctxB.colorSpace)
    expect(pixA[0]).not.toBe(pixB[0])

    const srgbA = readDecodePixels(ctxA.context, 0, 0, 1, 1, 'srgb')
    const srgbB = readDecodePixels(ctxB.context, 0, 0, 1, 1, 'srgb')
    expect(Array.from(srgbA)).toEqual(Array.from(srgbB))

    const fallback = fakeCanvas({ throwOnP3: true })
    const fallbackCtx = createDecodeContext(fallback.canvas, 'display-p3')
    expect(fallbackCtx.colorSpace).toBe('srgb')
    expect(Array.from(readDecodePixels(fallbackCtx.context, 0, 0, 1, 1, 'display-p3'))).toEqual([255, 0, 0, 255])
  })
})
