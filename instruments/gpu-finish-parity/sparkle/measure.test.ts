import { expect, it } from 'vitest'
import { SMOOTH_FINISHES, SWEEPS, compareSparkle, type SparkleRow } from './cases.mjs'
import { blink, change, loneliest } from './measure.mjs'

const SIDE = 32
const BOX = { x: 1, y: 1, w: SIDE - 2, h: SIDE - 2 }
const PER_PIXEL = 4

function picture(light: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4)
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) data.set([light(x, y), light(x, y), light(x, y), 255], (y * SIDE + x) * 4)
  return { width: SIDE, height: SIDE, data }
}

function spot(radius: number, at: number) {
  return picture((x, y) => 20 + 200 * Math.exp(-((x - 16 - at) ** 2 + (y - 16) ** 2) / (2 * radius * radius)))
}

const crossing = (radius: number) => Array.from({ length: 13 }, (_, k) => spot(radius, k / PER_PIXEL))

it('tells a highlight that falls between pixels from one that spans them', () => {
  expect(blink(crossing(0.25), BOX, PER_PIXEL).levels).toBeGreaterThan(3)
  expect(blink(crossing(1.5), BOX, PER_PIXEL).levels).toBeLessThan(1)
})

it('finds where and when a patch blinks', () => {
  const still = Array.from({ length: 9 }, () => picture(() => 20))
  const flashed = still.map((frame, k) => (k === 4 ? picture((x, y) => (Math.abs(x - 9) <= 2 && Math.abs(y - 21) <= 2 ? 120 : 20)) : frame))
  expect(blink(still, BOX, PER_PIXEL).levels).toBeCloseTo(0)
  expect(blink(flashed, BOX, PER_PIXEL)).toMatchObject({ x: 9, y: 21, frame: 4 })
  expect(blink(flashed, BOX, PER_PIXEL).levels).toBeCloseTo(75)
})

it('refuses a sweep too short or too coarse to show a blink', () => {
  expect(() => blink(crossing(1).slice(0, 4), BOX, PER_PIXEL)).toThrow(/more than one pixel/)
  expect(() => blink(crossing(1), BOX, 3)).toThrow(/even number/)
})

it('finds a lone bright pixel and passes over a bright pair', () => {
  const lone = picture((x, y) => (x === 7 && y === 12 ? 220 : 40))
  const pair = picture((x, y) => ((x === 7 || x === 8) && y === 12 ? 220 : 40))
  expect(loneliest(lone, BOX)).toMatchObject({ x: 7, y: 12 })
  expect(loneliest(lone, BOX).levels).toBeCloseTo(180)
  expect(loneliest(pair, BOX).levels).toBeCloseTo(0)
})

it('reports no movement between equal frames', () => {
  expect(change(spot(2, 0), spot(2, 0), BOX)).toBe(0)
  expect(change(spot(2, 0), spot(2, 6), BOX)).toBeGreaterThan(100)
})

it('keeps every sweep inside the page at both scales', () => {
  for (const make of Object.values(SWEEPS))
    for (const scale of [1, 2]) {
      const { box, frames } = make(scale)
      expect(box.x).toBeGreaterThan(0)
      expect(box.x + box.w).toBeLessThan(640 * scale)
      expect(box.y + box.h).toBeLessThan(480 * scale)
      expect(new Set(frames.map(String)).size).toBe(frames.length)
    }
})

const row = (page: string, blinks: number, lone: number): SparkleRow => ({
  page,
  preset: SMOOTH_FINISHES[0] ?? '',
  scale: 1,
  sweep: 'flat',
  blink: { levels: blinks },
  lone: { levels: lone },
})

it('fails a card that sparkles more than it did, or more than on three.js', () => {
  const three = row('three', 2, 5)
  const calm = row('gpu', 1, 5)
  expect(compareSparkle([calm, three], [calm, three])).toEqual([])
  expect(compareSparkle([row('gpu', 6, 5), row('three', 6, 5)], [calm, row('three', 6, 5)]).map((worse) => worse.than)).toEqual(['before'])
  expect(compareSparkle([row('gpu', 1, 90), three], null).map((worse) => worse.than)).toEqual(['three.js'])
  expect(() => compareSparkle([calm], null)).toThrow(/No row/)
})
