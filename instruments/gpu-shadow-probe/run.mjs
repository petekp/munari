// Frame-cost, first-frame, rounded-corner shadow, re-lift latency, and idle-source
// probe for `@petepetrash/munari/gpu`.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean).find(existsSync)

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function measureFrameTimes(page, count = 30) {
  return page.evaluate(
    (n) =>
      new Promise((resolve) => {
        const samples = []
        let last = performance.now()
        function step() {
          const now = performance.now()
          samples.push(now - last)
          last = now
          if (samples.length >= n) {
            const sorted = [...samples].sort((a, b) => a - b)
            const mean = samples.reduce((a, b) => a + b, 0) / samples.length
            resolve({
              meanMs: Number(mean.toFixed(2)),
              p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)),
            })
          } else {
            requestAnimationFrame(step)
          }
        }
        requestAnimationFrame(step)
      }),
    count,
  )
}

const server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
await server.listen()
const port = server.config.server.port ?? server.httpServer.address().port
const baseUrl = `http://localhost:${port}`
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: 'new',
  args: [...WEBGPU_CHROME_ARGS, '--window-size=1280,900'],
})

try {
  // 1. Flight idle source count + first-frame lift + frame time during drag/crumple.
  const flightPage = await browser.newPage()
  await flightPage.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
  await flightPage.goto(`${baseUrl}/?scene=flight&bare=1`, { waitUntil: 'load' })
  await flightPage.evaluate(() => document.fonts.ready)
  await flightPage.waitForSelector('.l14-card')
  await sleep(200)
  const flightIdleSources = await flightPage.evaluate(() => window.__munari?.stats?.()?.length ?? -1)
  const liftCoords = await flightPage.evaluate(() => {
    const r = document.querySelector('.l14-card').getBoundingClientRect()
    const d = document.querySelector('.l14-del').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + 28, dx: d.left + d.width / 2, dy: d.top + d.height / 2 }
  })
  const tLift0 = await flightPage.evaluate(() => performance.now())
  await flightPage.mouse.move(liftCoords.x, liftCoords.y)
  await flightPage.mouse.down()
  await flightPage.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    },
    { timeout: 10_000 },
  )
  const flightFirstFrameMs = Number(((await flightPage.evaluate(() => performance.now())) - tLift0).toFixed(1))
  const dragFrameStats = await measureFrameTimes(flightPage, 25)
  await flightPage.mouse.up()
  await flightPage.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'visible'
    },
    { timeout: 10_000 },
  )
  await flightPage.mouse.move(liftCoords.dx, liftCoords.dy)
  await flightPage.mouse.down()
  await sleep(300)
  const crumpleFrameStats = await measureFrameTimes(flightPage, 25)
  await flightPage.mouse.up()
  await flightPage.close()

  // 2. Rounded-corner GpuStudio Flight shadow frame time & corner shadow luma.
  const studioPage = await browser.newPage()
  await studioPage.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
  await studioPage.goto(`${baseUrl}/?scene=gpu-studio&bare=1`, { waitUntil: 'load' })
  await studioPage.waitForFunction(() => window.__gpuStudio?.presentation() === 'scene', { timeout: 20_000 })
  const studioRoundedFrameStats = await measureFrameTimes(studioPage, 25)
  const studioShadowSample = await studioPage.evaluate(async () => {
    const pt = window.__gpuStudio?.flightShadowSamplePoint?.()
    return pt ?? null
  })
  await studioPage.close()

  // 3. Non-exclusive re-lift latency on CandidateCopy (1st vs 2nd copy).
  const copyPage = await browser.newPage()
  await copyPage.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
  await copyPage.goto(`${baseUrl}/?scene=candidates&candidate=copy&bare=1`, { waitUntil: 'load' })
  await copyPage.evaluate(() => document.fonts.ready)
  await copyPage.waitForSelector('.cand-btn')
  const clickReliftMs = async () => {
    const t0 = await copyPage.evaluate(() => performance.now())
    await copyPage.click('.cand-btn')
    await copyPage.waitForFunction(() => Boolean(document.querySelector('.cand-code-holder[data-gone="true"]')), { timeout: 10_000 })
    const dt = (await copyPage.evaluate(() => performance.now())) - t0
    await copyPage.waitForFunction(() => !document.querySelector('.cand-code-holder[data-gone="true"]'), { timeout: 10_000 })
    await sleep(100)
    return Number(dt.toFixed(1))
  }
  const firstCopyMs = await clickReliftMs()
  const secondCopyMs = await clickReliftMs()
  const copyMetrics = await copyPage.evaluate(() => ({
    activeSources: window.__munari?.stats?.()?.length ?? -1,
    renders: window.__munari?.gpuStats?.('candidate-copy')?.renderCount ?? -1,
  }))
  await copyPage.close()

  console.log(
    JSON.stringify(
      {
        probe: 'gpu-shadow-probe',
        flightIdleSources,
        flightFirstFrameMs,
        dragFrameStats,
        crumpleFrameStats,
        studioRoundedFrameStats,
        studioShadowSample,
        candidateCopyFirstMs: firstCopyMs,
        candidateCopyReliftMs: secondCopyMs,
        copyMetrics,
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
  await server.close()
}
