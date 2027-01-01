import { describe, expect, it } from 'vitest'
import {
  blitSelection,
  drawBresenhamLine,
  eraseLine,
  extractRectSelection,
  flipPixelData,
  floodFill,
  hexToRgba,
  invertPixelData,
  rotatePixelData,
  samplePixelHex,
  type RotatedPixels,
} from './paintRaster'

function blank(w: number, h: number, hex = '#ffffff'): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  const c = hexToRgba(hex)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = c.r
    data[i + 1] = c.g
    data[i + 2] = c.b
    data[i + 3] = 255
  }
  return data
}

describe('paintRaster', () => {
  it('draws exact Bresenham endpoints and symmetric diagonals', () => {
    const data = blank(16, 16)
    drawBresenhamLine(data, 16, 16, 2, 2, 10, 10, '#ff0000', 1)
    for (let i = 2; i <= 10; i += 1) {
      expect(samplePixelHex(data, 16, 16, i, i)).toBe('#ff0000')
    }
    expect(samplePixelHex(data, 16, 16, 2, 3)).toBe('#ffffff')
  })

  it('scanline flood-fills an enclosed interior without leaking past borders', () => {
    const data = blank(12, 12)
    drawBresenhamLine(data, 12, 12, 2, 2, 8, 2, '#000000', 1)
    drawBresenhamLine(data, 12, 12, 8, 2, 8, 8, '#000000', 1)
    drawBresenhamLine(data, 12, 12, 8, 8, 2, 8, '#000000', 1)
    drawBresenhamLine(data, 12, 12, 2, 8, 2, 2, '#000000', 1)

    expect(floodFill(data, 12, 12, 5, 5, '#0080ff')).toBe(true)
    expect(samplePixelHex(data, 12, 12, 5, 5)).toBe('#0080ff')
    expect(samplePixelHex(data, 12, 12, 3, 7)).toBe('#0080ff')
    expect(samplePixelHex(data, 12, 12, 2, 2)).toBe('#000000')
    expect(samplePixelHex(data, 12, 12, 1, 1)).toBe('#ffffff')
    // Same-color fill is a no-op.
    expect(floodFill(data, 12, 12, 5, 5, '#0080ff')).toBe(false)
  })

  it('replaces only matching foreground pixels during Color Eraser drags', () => {
    const data = blank(10, 10, '#ffffff')
    drawBresenhamLine(data, 10, 10, 0, 4, 9, 4, '#ff0000', 1)
    drawBresenhamLine(data, 10, 10, 0, 5, 9, 5, '#0000ff', 1)

    eraseLine(data, 10, 10, 4, 4, 6, 4, 4, '#ffff00', '#ff0000')
    expect(samplePixelHex(data, 10, 10, 5, 4)).toBe('#ffff00')
    expect(samplePixelHex(data, 10, 10, 5, 5)).toBe('#0000ff')
    expect(samplePixelHex(data, 10, 10, 5, 3)).toBe('#ffffff')
  })

  it('skips background color pixels when blitting a transparent selection', () => {
    const data = blank(10, 10, '#ffffff')
    drawBresenhamLine(data, 10, 10, 1, 1, 3, 1, '#ff0000', 1)
    const sel = extractRectSelection(data, 10, 10, 0, 0, 5, 4, '#ffffff', true, false)
    expect(sel).not.toBeNull()
    drawBresenhamLine(data, 10, 10, 0, 7, 9, 7, '#00ff00', 1)
    if (sel) {
      blitSelection(data, 10, 10, { ...sel, x: 0, y: 6 })
    }
    expect(samplePixelHex(data, 10, 10, 2, 7)).toBe('#ff0000')
    expect(samplePixelHex(data, 10, 10, 0, 7)).toBe('#00ff00')
  })

  it('round-trips invert, flip, and 4x90° rotation', () => {
    const orig = blank(6, 4, '#123456')
    drawBresenhamLine(orig, 6, 4, 0, 0, 1, 0, '#ff8040', 1)
    const copy = new Uint8ClampedArray(orig)
    invertPixelData(copy)
    invertPixelData(copy)
    expect(copy).toEqual(orig)

    const flipped = flipPixelData(flipPixelData(orig, 6, 4, 'horizontal'), 6, 4, 'horizontal')
    expect(flipped).toEqual(orig)

    let rot: RotatedPixels = {
      width: 6,
      height: 4,
      pixels: new Uint8ClampedArray(orig),
    }
    for (let i = 0; i < 4; i += 1) {
      rot = rotatePixelData(rot.pixels, rot.width, rot.height, 90)
    }
    expect(rot.width).toBe(6)
    expect(rot.height).toBe(4)
    expect(rot.pixels).toEqual(orig)
  })
})
