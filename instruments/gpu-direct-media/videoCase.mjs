// The `<video>` case of `probe:gpu-direct-media`: the colour on the card
// follows the stream, the lifted video keeps its pointer and accessibility,
// and a paused one draws nothing.

import assert from 'node:assert/strict'
import { assertMediaInteractionAndAx, captureBox, centerRgb, waitForFrames } from './helpers.mjs'

// Screenshots, two drawn frames apart, in which a new video colour must show.
const VIDEO_PHASE_ATTEMPTS = 15

export async function checkVideo(page, DPR) {
  const videoBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-video'))
  const videoStatus = await page.evaluate(() => window.__directMediaProbe.statusOf('video'))
  assert.equal(videoStatus.engine, 'direct-media')
  assert.equal(videoStatus.presentation, 'scene')
  await assertMediaInteractionAndAx(page, videoBox, ['video', 'video-parent'], 'Live probe video', 'video')
  const waitForRgb = async (label, pred) => {
    for (let attempt = 0; attempt < VIDEO_PHASE_ATTEMPTS; attempt += 1) {
      await waitForFrames(page, 2)
      const rgb = centerRgb(await captureBox(page, videoBox, DPR))
      if (pred(rgb)) return rgb
    }
    throw new Error(`Timed out waiting for video phase ${label}; last rgb=${JSON.stringify(centerRgb(await captureBox(page, videoBox, DPR)))}`)
  }
  const vidRed = await waitForRgb('red', ([r, g]) => r > 180 && g < 90)
  await page.evaluate(() => window.__directMediaProbe.setVideoColor('#2f9e44'))
  const vidGreen = await waitForRgb('green', ([r, g]) => g > 130 && r < 90)
  await page.evaluate(() => window.__directMediaProbe.setVideoColor('#1971c2'))
  const vidBlue = await waitForRgb('blue', ([r, , b]) => b > 160 && r < 60)
  await page.evaluate(() => window.__directMediaProbe.pauseVideo())
  await waitForFrames(page, 4)
  const drawsBefore = await page.evaluate(() => window.__directMediaProbe.hostStats()?.renderCount ?? 0)
  assert.ok(drawsBefore > 0, `Expected renders > 0 before idle-zero check, got ${drawsBefore}`)
  await waitForFrames(page, 12)
  const drawsAfter = await page.evaluate(() => window.__directMediaProbe.hostStats()?.renderCount ?? 0)
  assert.equal(drawsAfter, drawsBefore, `Paused <video> kept rendering: ${drawsBefore} -> ${drawsAfter}`)
  await page.evaluate(() => window.__directMediaProbe.setVideoInScene(false))
  await page.waitForFunction(() => window.__directMediaProbe.statusOf('video')?.presentation === 'page', { timeout: 5_000 })
  await page.evaluate(() => window.__directMediaProbe.setVideoInScene(true))
  await page.waitForFunction(() => window.__directMediaProbe.statusOf('video')?.presentation === 'scene', { timeout: 5_000 })
  console.log(`    (${vidRed} -> ${vidGreen} -> ${vidBlue}, paused ${drawsBefore} -> ${drawsAfter})`)
}
