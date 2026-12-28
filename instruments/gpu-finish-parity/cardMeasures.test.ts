import { expect, it } from 'vitest'
import { compareCards } from './cardMeasures.mjs'

const SCALE = 2
const CARD = { left: 0, top: 0, width: 60, height: 40 }
const HIGHLIGHT = { left: 20, top: 10, width: 20, height: 20 }

function card(body: number, reach: number) {
  const [width, height] = [CARD.width * SCALE, CARD.height * SCALE]
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const light = Math.hypot(x - width / 2, y - height / 2) < reach ? 250 : body
      data.set([light, light, light, 255], (y * width + x) * 4)
    }
  return { width, height, data }
}

it('sees a wider highlight in the box around it that the whole card hides', () => {
  const [narrow, wide] = [card(60, 4), card(60, 8)]
  const whole = compareCards(narrow, wide, CARD, SCALE)
  const around = compareCards(narrow, wide, HIGHLIGHT, SCALE)
  expect(whole.p95).toBe(0)
  expect(around.mean).toBeGreaterThan(5 * whole.mean)
  expect(around.second.brightShare).toBeGreaterThan(3 * around.first.brightShare)
})

it('measures a darker body in levels', () => {
  const gap = compareCards(card(60, 4), card(45, 4), CARD, SCALE)
  expect(gap.p95).toBe(15)
  expect(gap.first.peak).toBeCloseTo(gap.second.peak)
})

it('refuses a box outside the picture and pictures of different sizes', () => {
  expect(() => compareCards(card(60, 4), card(60, 4), { ...CARD, left: 30 }, SCALE)).toThrow(/leaves the image/)
  expect(() => compareCards(card(60, 4), { ...card(60, 4), width: 60 }, CARD, SCALE)).toThrow(/differ in size/)
})
