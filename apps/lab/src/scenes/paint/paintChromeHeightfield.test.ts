import { describe, expect, it } from 'vitest'
import {
  rasterizeChromeHeightfield,
  type ChromeControlBox,
  type ChromeHeightfieldData,
} from './paintChromeHeightfield'

function pixelAt(hf: ChromeHeightfieldData, x: number, y: number) {
  const idx = (y * hf.width + x) * 4
  return {
    r: hf.bytes[idx]!,
    g: hf.bytes[idx + 1]!,
    b: hf.bytes[idx + 2]!,
    a: hf.bytes[idx + 3]!,
  }
}

describe('rasterizeChromeHeightfield', () => {
  it('encodes outward world-space bevel normals and plateau height on a raised control', () => {
    const box: ChromeControlBox = { x: 10, y: 10, width: 20, height: 20, kind: 'raised', bevelPx: 3 }
    const hf = rasterizeChromeHeightfield(40, 40, [box], false)

    // Left edge faces -X, right faces +X, top faces +Y (up), bottom faces -Y (down).
    expect(pixelAt(hf, 10, 20).r).toBeLessThan(128)
    expect(pixelAt(hf, 29, 20).r).toBeGreaterThan(128)
    expect(pixelAt(hf, 20, 10).g).toBeGreaterThan(128)
    expect(pixelAt(hf, 20, 29).g).toBeLessThan(128)

    // Flat center plateau sits above deck with neutral normal.
    const center = pixelAt(hf, 20, 20)
    expect(center.r).toBe(128)
    expect(center.g).toBe(128)
    expect(center.b).toBeGreaterThan(128)
    expect(center.a).toBe(255)

    // Outer 1px seam carries subtle contact AO.
    expect(pixelAt(hf, 9, 20).a).toBeLessThan(255)
  })

  it('flips all four bevel normals inward, lowers height, and adds cavity AO on sunken/pressed boxes', () => {
    const box: ChromeControlBox = { x: 10, y: 10, width: 20, height: 20, kind: 'sunken', bevelPx: 3 }
    const hf = rasterizeChromeHeightfield(40, 40, [box], false)

    expect(pixelAt(hf, 10, 20).r).toBeGreaterThan(128)
    expect(pixelAt(hf, 29, 20).r).toBeLessThan(128)
    expect(pixelAt(hf, 20, 10).g).toBeLessThan(128)
    expect(pixelAt(hf, 20, 29).g).toBeGreaterThan(128)

    const center = pixelAt(hf, 20, 20)
    expect(center.b).toBeLessThan(128)
    expect(center.a).toBeLessThan(255)

    const pressed = rasterizeChromeHeightfield(40, 40, [{ ...box, kind: 'pressed' }], false)
    expect(pixelAt(pressed, 20, 10).g).toBeLessThan(128)
    expect(pixelAt(pressed, 20, 20).b).toBeLessThan(128)
    expect(pixelAt(pressed, 20, 20).a).toBeLessThan(255)
  })

  it('stacks floating FG swatch higher than raised BG swatch inside a sunken well', () => {
    const boxes: readonly ChromeControlBox[] = [
      { x: 4, y: 4, width: 32, height: 32, kind: 'sunken' },
      { x: 14, y: 14, width: 16, height: 16, kind: 'raised' },
      { x: 8, y: 8, width: 14, height: 14, kind: 'floating' },
    ]
    const hf = rasterizeChromeHeightfield(40, 40, boxes, false)

    const wellHeight = pixelAt(hf, 6, 33).b
    const bgHeight = pixelAt(hf, 26, 26).b
    const fgHeight = pixelAt(hf, 15, 15).b

    expect(wellHeight).toBeLessThan(bgHeight)
    expect(bgHeight).toBeLessThan(fgHeight)
  })

  it('clamps out-of-bounds and ignores zero-size boxes safely', () => {
    const boxes: readonly ChromeControlBox[] = [
      { x: -10, y: -5, width: 20, height: 20, kind: 'raised' },
      { x: 5, y: 5, width: 0, height: 10, kind: 'sunken' },
      { x: 30, y: 30, width: 50, height: 50, kind: 'floating' },
    ]
    const hf = rasterizeChromeHeightfield(32, 32, boxes, true)
    expect(hf.bytes.length).toBe(32 * 32 * 4)
    expect(pixelAt(hf, 2, 2).b).toBeGreaterThan(128)
    expect(pixelAt(hf, 31, 31).b).toBeGreaterThan(128)
  })

  it('preserves unclipped bevel geometry when a scrolled box is clipped at the viewport', () => {
    const box: ChromeControlBox = {
      x: 10,
      y: 4,
      width: 20,
      height: 24,
      kind: 'raised',
      bevelPx: 3,
      clip: { x: 0, y: 12, width: 40, height: 28 },
    }
    const hf = rasterizeChromeHeightfield(40, 40, [box], false)

    // Pixels above the clip remain flush deck.
    expect(pixelAt(hf, 20, 10).b).toBe(128)
    // Top visible row (y=12) is the button's interior plateau, NOT a fake top bevel.
    const clippedRow = pixelAt(hf, 20, 12)
    expect(clippedRow.r).toBe(128)
    expect(clippedRow.g).toBe(128)
    expect(clippedRow.b).toBeGreaterThan(128)
    // Real bottom edge (y=27) still carries its downward bevel normal.
    expect(pixelAt(hf, 20, 27).g).toBeLessThan(128)
    // Visible bottom contact seam (y=28) survives top clipping.
    expect(pixelAt(hf, 20, 28).a).toBe(215)
  })

  it('does not leak a contact AO seam outside a flush scroll viewport edge', () => {
    const flush: ChromeControlBox = {
      x: 10,
      y: 12,
      width: 20,
      height: 16,
      kind: 'raised',
      bevelPx: 3,
      clip: { x: 0, y: 12, width: 40, height: 28 },
    }
    const hf = rasterizeChromeHeightfield(40, 40, [flush], false)
    // Row above the clip viewport (y=11) must stay clean.
    expect(pixelAt(hf, 20, 11).a).toBe(255)
    // Visible bottom seam (y=28) still draws.
    expect(pixelAt(hf, 20, 28).a).toBe(215)
  })
})
