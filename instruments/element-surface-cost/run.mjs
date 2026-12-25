// probe:element-surface-cost — what an ElementSurface costs a page: the
// time from attaching it to its first drawn frame, and the main-thread time
// per frame while a scroll moves the element it draws.
//
// Serves gpu-runtime's ElementSurface fixture (elementSurfaceFixture.tsx).
// First frame: the fixture attaches the ElementSurface to a form already on
// the page and times it to the presentation change that follows the first
// draw. That span holds the placement check, the copy build (a dynamic
// import on the first attach), the capture, the upload and the draw.
// Frame cost: three kinds of block, each run with the ElementSurface
// attached and detached, alternating in one page load (an attached block
// waits for the copy to settle first). In an idle block nothing moves; in a
// scroll block the shared scroller moves the form and the canvas together;
// in a motion block an animation moves the form against the canvas, so the
// copy is placed and drawn again each frame. Each block reads Chrome's
// TaskDuration and ScriptDuration over its frames. The difference per frame
// is the main-thread cost of the ElementSurface. GPU time and compositor
// time are not in it. The run fails when the copy is drawn on fewer than
// half the frames of a motion block.
//
// ELEMENT_SURFACE_COST_ENGINE=native|snapdom, ELEMENT_SURFACE_COST_LOADS=10,
// ELEMENT_SURFACE_COST_PAIRS=6. Run on a machine with a GPU; STRICT_CAPABILITY=1
// fails the native run unless the html-in-canvas engine drew the copy.
//
// Limits: one Surface on the page.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { HTML_IN_CANVAS_ENGINE } from '../captureEngineNames.ts'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { elementSurfaceFixturePlugin, openElementSurface, waitForElementSurface } from '../gpu-runtime/elementSurfaceCheck.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const labRoot = path.join(ROOT, 'apps', 'lab')
const engine = process.env.ELEMENT_SURFACE_COST_ENGINE ?? 'native'
const LOADS = Number(process.env.ELEMENT_SURFACE_COST_LOADS ?? '10')
const PAIRS = Number(process.env.ELEMENT_SURFACE_COST_PAIRS ?? '6')
const strict = process.env.STRICT_CAPABILITY === '1'

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

async function drawn(page, label) {
  await waitForElementSurface(page, `${label} first draw`, () => window.elementSurfaceProof.firstSceneAt > 0)
  await waitForElementSurface(page, `${label} settle`, () => window.elementSurfaceProof.settled())
}

async function firstFrame(browser, baseUrl) {
  const spans = []
  for (let load = 0; load < LOADS; load++) {
    const { page, errors } = await openElementSurface(browser, baseUrl, 2, `engine=${engine}&attach=later`)
    try {
      await page.evaluate(() => window.elementSurfaceProof.attach())
      await drawn(page, 'first frame')
      const proof = await page.evaluate(() => ({ span: window.elementSurfaceProof.firstSceneAt - window.elementSurfaceProof.attachedAt, engine: window.elementSurfaceProof.statuses.at(-1)?.engine ?? null }))
      if (strict && engine === 'native') assert.equal(proof.engine, HTML_IN_CANVAS_ENGINE, `the copy was drawn by ${proof.engine}`)
      assert.deepEqual(errors, [], errors.join('; '))
      spans.push(proof.span)
    } finally {
      await page.close()
    }
  }
  return { loads: spans.length, medianMs: quantile(spans, 0.5), p90Ms: quantile(spans, 0.9), maxMs: Math.max(...spans), firstLoadMs: spans[0] }
}

// What moves in a block: nothing; the shared scroller, 3 CSS px a frame and
// back, so the form stays in view; or the form's column, by an animation on
// its translate, which moves the form against the canvas.
const MOTIONS = {
  idle: () => Promise.resolve(),
  scroll: () => {
    const scroller = window.elementSurfaceProof.scroller()
    return new Promise((resolve) => {
      let frame = 0
      const step = () => {
        scroller.scrollTop = frame < 30 ? scroller.scrollTop + 3 : scroller.scrollTop - 3
        if (++frame < 60) requestAnimationFrame(step)
        else requestAnimationFrame(() => resolve())
      }
      requestAnimationFrame(step)
    })
  },
  motion: () => {
    const column = document.getElementById('column')
    const animation = column.animate([{ translate: '0 0' }, { translate: '0 40px' }], { duration: 500, direction: 'alternate', iterations: 2 })
    return animation.finished.then(() => animation.cancel())
  },
  // The same motion written to the column's inline style every frame, as an
  // animation library does. The copy follows its ancestors' attributes
  // (elementCopyFollow.ts), so each write can rebuild the copy, which a
  // WAAPI animation never does.
  inline: () => {
    const column = document.getElementById('column')
    return new Promise((resolve) => {
      let start = null
      const step = (now) => {
        start ??= now
        const t = (now - start) / 500
        if (t >= 2) {
          column.style.translate = ''
          requestAnimationFrame(() => resolve())
          return
        }
        column.style.translate = `0 ${40 * (t < 1 ? t : 2 - t)}px`
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
  },
}

async function frameCost(browser, baseUrl) {
  const { page, errors } = await openElementSurface(browser, baseUrl, 2, `engine=${engine}&attach=later&pageHeight=4000`)
  const cdp = await page.createCDPSession()
  await cdp.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const frameCount = () => page.evaluate(() => new Promise((resolve) => {
    let frames = 0
    const count = () => { frames++; if (!window.__costDone) requestAnimationFrame(count); else resolve(frames) }
    window.__costDone = false
    requestAnimationFrame(count)
  }))
  const block = async (attached, motion) => {
    if (attached) {
      await page.evaluate(() => window.elementSurfaceProof.attach())
      await drawn(page, 'frame cost')
    } else {
      await page.evaluate(() => window.elementSurfaceProof.detach())
    }
    const before = await metrics()
    const renders = (await page.evaluate(() => window.elementSurfaceProof.stats())).renderCount
    await page.evaluate(() => {
      window.__copyBuilds = 0
      window.__copyWatch?.disconnect()
      const builds = () => Array.from(document.querySelectorAll('canvas [data-api-snapshot$="-0"]'), (root) => root.getAttribute('data-api-snapshot'))
      const seen = new Set(builds())
      window.__copyWatch = new MutationObserver(() => {
        for (const id of builds()) if (!seen.has(id)) { seen.add(id); window.__copyBuilds++ }
      })
      window.__copyWatch.observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-api-snapshot'] })
    })
    const counting = frameCount()
    await page.evaluate(`(${MOTIONS[motion].toString()})()`)
    if (motion === 'idle') await new Promise((resolve) => setTimeout(resolve, 1000))
    await page.evaluate(() => { window.__costDone = true })
    const frames = await counting
    const after = await metrics()
    const drawnFrames = (await page.evaluate(() => window.elementSurfaceProof.stats())).renderCount - renders
    const copyBuilds = await page.evaluate(() => { window.__copyWatch.disconnect(); return window.__copyBuilds })
    return { taskMs: ((after.TaskDuration - before.TaskDuration) * 1000) / frames, scriptMs: ((after.ScriptDuration - before.ScriptDuration) * 1000) / frames, frames, drawnFrames, copyBuilds }
  }
  try {
    const results = {}
    for (const motion of Object.keys(MOTIONS)) {
      const pairs = []
      for (let pair = 0; pair < PAIRS; pair++) {
        const order = pair % 2 === 0 ? [true, false] : [false, true]
        const blocks = {}
        for (const attached of order) blocks[attached ? 'on' : 'off'] = await block(attached, motion)
        pairs.push({ taskDeltaMs: blocks.on.taskMs - blocks.off.taskMs, scriptDeltaMs: blocks.on.scriptMs - blocks.off.scriptMs, frames: blocks.on.frames, drawnOn: blocks.on.drawnFrames, drawnOff: blocks.off.drawnFrames, copyBuildsOn: blocks.on.copyBuilds })
      }
      const deltas = pairs.map((pair) => pair.taskDeltaMs)
      results[motion] = { medianTaskDeltaMs: quantile(deltas, 0.5), minTaskDeltaMs: Math.min(...deltas), maxTaskDeltaMs: Math.max(...deltas), medianScriptDeltaMs: quantile(pairs.map((pair) => pair.scriptDeltaMs), 0.5), drawnPerBlock: pairs.map((pair) => pair.drawnOn), framesPerBlock: pairs.map((pair) => pair.frames), copyBuildsPerBlock: pairs.map((pair) => pair.copyBuildsOn) }
    }
    assert.ok(results.motion.drawnPerBlock.every((drawn, i) => drawn >= 0.5 * results.motion.framesPerBlock[i]), `the copy did not follow the moving form: ${JSON.stringify(results.motion)}`)
    assert.deepEqual(errors, [], errors.join('; '))
    return results
  } finally {
    await page.close()
  }
}

const server = await createServer({ configFile: path.join(labRoot, 'vite.config.ts'), root: labRoot, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 }, plugins: [elementSurfaceFixturePlugin] })
await server.listen()
const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await launchChrome({ executablePath: findChrome(), headless: true, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] })
try {
  const firstFrameResult = await firstFrame(browser, baseUrl)
  console.log(JSON.stringify({ engine, firstFrame: firstFrameResult }))
  console.log(JSON.stringify({ engine, frameCost: await frameCost(browser, baseUrl) }, null, 1))
} finally {
  await browser.close()
  await server.close()
}
