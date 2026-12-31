// probe:drag-pacing — how closely a slider's thumb follows the hand when
// snapDOM draws the card, and what that costs the scene around it.
//
// The page (main.tsx) lifts a card with a slider into a three.js scene that
// never stops moving, and drags the slider for two seconds at a time. Each
// round tries every pace once, in an order that turns by one each round, and
// the first block is thrown away. The table gives, for each pace: the frames
// the thumb trails the hand (median, 95th percentile, and the share of moves
// on show within 2), captures a second and their cost, frames a second, the
// share of frames over 20 ms, and the time from the release to its picture.
//
// A run of the small card in Chrome fails unless the library's pace keeps the
// thumb within 2 frames for 90% of the moves, and the old gap does not
// (report.mjs). DRAG_PACING_FAULT=old-gap puts the old gap back and has to fail.
// `subject=element` drags the card on the page while the scene draws a
// `useElementCapture` of it. There DRAG_PACING_FAULT=element-unheard has to fail.
//
// DRAG_PACING_QUERY='card=heavy&rounds=4&arms=gap,built&drag=mouse' picks the
// card (small, medium, heavy, large, huge), the paces (gap, selection, cost,
// over2, frame, built) and the hand (slider, selection, mouse, finger; add
// `pixels` to find the thumb on the canvas). DRAG_PACING_BROWSER=open prints
// the address and waits for a browser you open, such as Safari. It serves a
// production build, because Vite's dev server did not run this page in Safari.
// DRAG_PACING_OUTPUT names the folder for raw.json, which report.mjs reads.
//
// Limits: frame times are the page's own, not the display's. `slider` and
// `selection` send events from the page, so only `mouse` and `finger`, which
// need Chrome, pass through the relay. Headless Chrome drops no frames where
// Safari does, so judge the cost to the scene in Safari.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { paceProblems, reportOf } from './report.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const here = import.meta.dirname
const output = path.resolve(process.env.DRAG_PACING_OUTPUT ?? path.join(tmpdir(), 'munari-drag-pacing'))
const query = process.env.DRAG_PACING_QUERY ?? 'card=small'
const fault = process.env.DRAG_PACING_FAULT
assert(fault === undefined || fault in faults, `DRAG_PACING_FAULT is one of ${Object.keys(faults)}`)
const isOpenedByHand = process.env.DRAG_PACING_BROWSER === 'open'

let settle
const result = new Promise((resolve) => { settle = resolve })
const site = path.join(output, 'site')
await build({
  configFile: false,
  root: here,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  build: { outDir: site, emptyOutDir: true, target: 'esnext', chunkSizeWarningLimit: 5000 },
  plugins: [sourcePatchPlugin('drag-pacing', sourcePatches, () => ({ fault }))],
})
const bodyOf = async (request) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
const server = await preview({
  configFile: false,
  root: here,
  logLevel: 'warn',
  build: { outDir: site },
  preview: { host: '127.0.0.1', port: Number(process.env.DRAG_PACING_PORT ?? 4399), strictPort: true },
  plugins: [{
    name: 'drag-pacing-result',
    configurePreviewServer({ middlewares }) {
      middlewares.use('/result', async (request, response) => { settle(JSON.parse(await bodyOf(request))); response.end() })
    },
  }],
})
const url = `http://127.0.0.1:${server.httpServer.address().port}/?${query}`
let browser
try {
  if (isOpenedByHand) console.log(`open ${url}`)
  else {
    browser = await launchChrome({ executablePath: requireChrome(), headless: true, args: [...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 2, hasTouch: query.includes('drag=finger') } })
    const page = await browser.newPage()
    page.on('pageerror', (error) => settle({ error: String(error) }))
    page.on('console', (message) => { if (message.type() === 'error') console.log(message.text()) })
    const devtools = await page.createCDPSession()
    const TOUCH = { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }
    await page.exposeFunction('__moveHand', async (drag, phase, x, y) => {
      if (drag === 'mouse') {
        await page.mouse.move(x, y)
        if (phase === 'down') await page.mouse.down()
        if (phase === 'up') await page.mouse.up()
      } else await devtools.send('Input.dispatchTouchEvent', { type: TOUCH[phase], touchPoints: phase === 'up' ? [] : [{ x, y, id: 1 }] })
    })
    await page.goto(url)
  }
  const measured = await result
  assert.equal(measured.error, undefined, measured.error)
  await mkdir(output, { recursive: true })
  await writeFile(path.join(output, 'raw.json'), JSON.stringify(measured))
  console.log(reportOf([measured]))
  if (!isOpenedByHand) assert.deepEqual(paceProblems(measured), [])
} finally {
  await browser?.close()
  await server.close()
}
