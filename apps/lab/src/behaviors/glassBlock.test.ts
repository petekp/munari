import { describe, expect, it } from 'vitest'
import { EDGES, GlassBlock, type GlassBox } from './glassBlock'
import { glassFeel, stretchFeel } from './glassFeel'

const box: GlassBox = { left: 0, right: 90, top: 100, bottom: 240 }
const make = () => new GlassBlock(glassFeel, stretchFeel, box, 24)

function frame(block: GlassBlock, ms: number, at: GlassBox = block.wanted()) {
  block.aim(at)
  const count = Math.ceil(ms / (1000 / 240))
  for (let i = 0; i < count; i++) block.advance(ms / 1000 / count, count - i)
}
const bottomOf = (block: GlassBlock) => block.shape().pose.y + block.shape().half.y
const widthOf = (block: GlassBlock) => 2 * block.shape().half.x

describe('a piece stretched by an edge', () => {
  it.each([60, 120])('keeps the edge under a finger at a steady speed, at %i frames a second', (fps) => {
    const block = make()
    block.press([{ finger: { x: 45, y: 236 }, edges: ['bottom'] }])
    let y = 236
    for (let i = 0; i < fps / 2; i++) {
      y += 600 / fps
      block.move({ x: 45, y })
      frame(block, 1000 / fps)
    }
    expect(Math.abs(bottomOf(block) - (y + 4))).toBeLessThan(1.5)
  })

  it('draws in across the pull and fills out again', () => {
    const block = make()
    block.press([{ finger: { x: 45, y: 236 }, edges: ['bottom'] }])
    for (let i = 0; i < 30; i++) frame(block, 16)
    const held = widthOf(block)
    for (let i = 1; i <= 12; i++) {
      block.move({ x: 45, y: 236 + i * 10 })
      frame(block, 16)
    }
    expect(widthOf(block)).toBeLessThan(held * 0.93)
    for (let i = 0; i < 60; i++) frame(block, 16)
    expect(Math.abs(widthOf(block) - held)).toBeLessThan(0.5)
  })

  it('comes to rest where it belongs', () => {
    const block = make()
    block.press([{ finger: { x: 45, y: 236 }, edges: ['bottom'] }])
    block.move({ x: 45, y: 300 })
    frame(block, 16)
    block.release()
    for (let i = 0; i < 180; i++) frame(block, 16, { ...box, bottom: 310 })
    expect(block.box).toEqual({ ...box, bottom: 310 })
    expect(block.advance(1 / 60, 1)).toBe(false)
  })

  it('moves whole when every edge is held', () => {
    const block = make()
    block.press([{ finger: { x: 45, y: 170 }, edges: EDGES }])
    for (let i = 1; i <= 30; i++) {
      block.move({ x: 45 + i * 4, y: 170 })
      frame(block, 16)
    }
    const { left, right } = block.box
    expect(right - left).toBeCloseTo(90, 3)
    expect(Math.abs(left - 120)).toBeLessThan(1)
  })
})
