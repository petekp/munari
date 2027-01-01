import { describe, expect, it } from 'vitest'
import {
  applySurfaceEraserSegment,
  applySurfacePencilSegment,
  applySurfaceSpray,
  createInkBuffer,
  sampleMaterialCatch,
  type InkBuffer,
} from './paintSurfaceInk'
import type { MaterialPresetId } from './paintTypes'

function totalAlpha(buf: InkBuffer): number {
  let sum = 0
  for (let i = 3; i < buf.pixels.length; i += 4) sum += buf.pixels[i] ?? 0
  return sum
}

function makeSeededRng(seed = 42): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

describe('paintSurfaceInk', () => {
  it('makes dry pencil deposit far more ink on paper and frosted glass than on slick lacquer or clear glass', () => {
    const drawPencil = (material: MaterialPresetId) => {
      const shape = { material, width: 160, height: 120 }
      const buf = createInkBuffer(shape.width, shape.height)
      applySurfacePencilSegment(buf, shape, { x: 0.15, y: 0.5 }, { x: 0.85, y: 0.5 }, '#111111', 3)
      return totalAlpha(buf)
    }

    const paper = drawPencil('paper-cold-press')
    const frosted = drawPencil('glass-frosted')
    const lacquer = drawPencil('lacquer-gloss')
    const clearGlass = drawPencil('glass-clear')

    expect(paper).toBeGreaterThan(lacquer * 2)
    expect(frosted).toBeGreaterThan(clearGlass * 2.5)
  })

  it('catches raised rubber-grip dot caps strongly while leaving recessed valleys nearly clean', () => {
    // Dot center sits at fract(cx / 8) = 0.5 -> cx = 4, cy = 4; valley sits near corner (0, 0).
    const onDot = sampleMaterialCatch('dots', 4, 4)
    const inValley = sampleMaterialCatch('dots', 0, 0)
    expect(onDot).toBe(1)
    expect(inValley).toBeLessThan(0.2)
  })

  it('generates downward gravity drips when spraying wet lacquer heavily, while velvet stays drip-free', () => {
    const sprayCenter = (material: MaterialPresetId) => {
      const shape = { material, width: 160, height: 160 }
      const buf = createInkBuffer(shape.width, shape.height)
      const rng = makeSeededRng(7)
      for (let i = 0; i < 18; i += 1) {
        applySurfaceSpray(buf, shape, { x: 0.5, y: 0.35 }, 10, '#00ffff', rng)
      }
      // Sum alpha strictly below the spray radius (`y > 0.45`).
      let below = 0
      const startY = Math.floor(buf.height * 0.45)
      for (let y = startY; y < buf.height; y += 1) {
        for (let x = 0; x < buf.width; x += 1) {
          below += buf.pixels[(y * buf.width + x) * 4 + 3] ?? 0
        }
      }
      return below
    }

    expect(sprayCenter('lacquer-gloss')).toBeGreaterThan(0)
    expect(sprayCenter('velvet')).toBe(0)
  })

  it('wipes clear glass clean in one eraser pass while velvet retains partial stain', () => {
    const eraseAfterPencil = (material: MaterialPresetId) => {
      const shape = { material, width: 120, height: 120 }
      const buf = createInkBuffer(shape.width, shape.height)
      applySurfacePencilSegment(buf, shape, { x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }, '#ff0000', 2)
      const before = totalAlpha(buf)
      applySurfaceEraserSegment(buf, shape, { x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 28)
      const after = totalAlpha(buf)
      return { before, after }
    }

    const glass = eraseAfterPencil('glass-clear')
    const velvet = eraseAfterPencil('velvet')
    expect(glass.before).toBeGreaterThan(0)
    expect(glass.after).toBe(0)
    expect(velvet.before).toBeGreaterThan(0)
    expect(velvet.after).toBeGreaterThan(velvet.before * 0.35)
  })
})
