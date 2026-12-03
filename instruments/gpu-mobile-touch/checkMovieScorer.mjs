import assert from 'node:assert/strict'
import { createMobileScorer } from './score.ts'

export async function checkMovieScorer(page) {
  const geometry = {
    width: 390,
    height: 480,
    movieBoxes: { 6: { x: 140, fromMark: 32, width: 140, height: 78, visibleHeight: 66 } },
  }
  const scorer = await page.evaluateHandle(createMobileScorer, null, geometry)
  try {
    const values = await scorer.evaluate((owner) => {
      const canvas = document.createElement('canvas')
      canvas.width = 390
      canvas.height = 480
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      const fill = (x, y, w, h, color) => {
        ctx.fillStyle = color
        ctx.fillRect(x, y, w, h)
      }
      fill(0, 0, 390, 480, '#131922')
      for (const x of [12, 72]) {
        fill(x, 90, 24, 24, 'rgb(240 84 240)')
        fill(x + 24, 90, 24, 24, 'rgb(18 24 24)')
      }
      fill(120, 90, 24, 24, 'rgb(0 220 240)')
      fill(140, 134, 140, 66, 'rgb(37 50 66)')
      const sample = () => owner.inspect({ ctx, width: 390, height: 480 }).movies[6]
      const blank = sample()
      fill(165, 167, 52, 10, 'rgb(235 65 125)')
      const hiddenCodeOnly = sample()
      for (let cell = 0; cell < 8; cell++) {
        const white = cell === 0 || (cell > 0 && cell < 7 && ((37 >> (cell - 1)) & 1) === 1)
        fill(140 + cell * 17.5, 134, 17.5, 13, white ? 'white' : 'black')
      }
      const coded = sample()
      fill(12, 90, 24, 24, 'black')
      return { blank, hiddenCodeOnly, coded, missingReference: sample() ?? null }
    })
    assert.deepEqual(values, { blank: 'blank', hiddenCodeOnly: 'unknown', coded: 37, missingReference: null })
  } finally {
    await scorer.dispose()
  }
}
