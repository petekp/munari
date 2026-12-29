// Glass lab — open the built lab with each capture engine, then drag the capsule,
// reverse, release and settle. Navigation to the first observed scene status
// includes page startup. Chrome's TaskDuration covers all main-thread tasks.
// The sum of GPU render pass times can count overlapping passes twice. Neither
// measure includes the time to physical display. Run after the lab build.

import assert from 'node:assert/strict'
import path from 'node:path'
import { preview } from 'vite'
import { assertEngine, reportedEngine } from '../captureEngineNames.ts'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const server = await preview({ root, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } })
const url = `http://127.0.0.1:${server.httpServer.address().port}/?scene=glass-lab`

async function sample(page) {
  await page.waitForFunction(() => window.passTimer.pending === 0)
  const metrics = await page.metrics()
  const result = await page.evaluate(() => ({
    ...window.__munari.gpuStats('glass-lab'),
    timer: { ...window.passTimer },
  }))
  assert.ok(result.timer.timed && result.timer.untimed === 0 && result.timer.pending === 0, 'Incomplete render pass timing')
  return { ...result, taskMs: metrics.TaskDuration * 1000 }
}

async function measure(browser, snapdom) {
  const page = await browser.newPage()
  const errors = watchPageErrors(page)
  const read = () => page.evaluate(() => window.__munari.gpuStats('glass-lab'))
  const rest = () => waitForCanvasSettle(page, read, 'Glass lab', 6000)
  try {
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 })
    await page.evaluateOnNewDocument(installPassTimer)
    await page.goto(url + (snapdom ? '&capture=snapdom' : ''), { waitUntil: 'domcontentloaded' })
    const ready = await page.waitForFunction(() =>
      document.querySelector('.gl-scene[data-state="scene"] .gl-hit:not([hidden])') && performance.now(),
    )
    const firstObservedMs = await ready.jsonValue()
    await assertEngine(page, snapdom)
    await rest()
    const grip = await page.waitForSelector('.gl-hit', { visible: true })
    const box = await grip.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await rest()
    const before = await sample(page)
    await page.mouse.down()
    await page.mouse.move(x + 420, y + 82, { steps: 28 })
    const past = (origin, distance) => {
      const grip = document.querySelector('.gl-hit[data-held="true"]')
      if (!grip) return false
      const rect = grip.getBoundingClientRect()
      return Math.abs(rect.x + rect.width / 2 - origin - distance) < 1
    }
    await page.waitForFunction(past, {}, x, 420)
    await page.mouse.move(x + 50, y - 68, { steps: 23 })
    await page.waitForFunction(past, {}, x, 50)
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelector('.gl-hit[data-held="false"]'))
    await rest()
    const after = await sample(page)
    const frames = after.renderCount - before.renderCount
    const gpuMs = after.timer.passMs - before.timer.passMs
    const taskMs = after.taskMs - before.taskMs
    assert.ok(frames > 1 && gpuMs > 0 && taskMs > 0, 'Missing frame or timing observations')
    assert.ok(after.timer.passes - before.timer.passes >= 2 * frames, 'Missing base or glass passes')
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({
      engine: await reportedEngine(page), firstObservedMs, frames,
      mainTaskMsPerDraw: taskMs / frames,
      gpuPassMsPerDraw: gpuMs / frames,
    }))
  } finally {
    await page.close()
  }
}

const browser = await launchChrome({
  executablePath: requireChrome(), headless: true,
  args: [...CAPTURE_CHROME_ARGS, '--enable-webgpu-developer-features'],
})
try {
  await measure(browser, false)
  await measure(browser, true)
} finally {
  await browser.close()
  await server.close()
}
