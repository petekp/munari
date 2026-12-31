// surface-occlusion probe — a nearer scene mesh takes a real click from the bent
// Surface behind it, and what asking costs (decisions.md #78).
//
// The law, by a real mouse at the middle of a card's text area:
//
// - With a post in front of the card, a click does not focus the text area. With
//   the post behind the card or beside the pointer, it does.
// - With a no-op `raycast` on the post in front, a click focuses the text area.
// - The answer follows the scene under a pointer that does not move: a press
//   after the post comes in front does not focus, and one after it leaves does.
// - A pointer that left the card hovers nothing when the card then bends.
// - With the pointer and the scene at rest, the post is raycast on fewer than 5
//   frames in 100.
//
// The faults: until 0.6.0 a click passed through the mesh (23 Nov 2026), and a
// stale pointer event kept the card hovered (25 Nov 2026). Until 10 Dec 2026 a
// resting pointer raycast every mesh on every frame. FAULT names a deliberate
// one from sourcePatches.mjs, and the run must then fail.
//
// cost.mjs measures the cost, and only the rest bound is judged. Runs both
// capture engines unless ENGINE names one. The snapDOM run launches Chrome
// without the CanvasDrawElement flag, so it is also the no-flag path.
// Limits: the card is bent, so the relay carries every click. The native route's
// own check is surfaceNativeRouteOcclusion.test.ts. No finger is tested.
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { collectPageErrors } from '../pageErrors.mjs'
import { sourceAliases } from '../sourceAliases.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { pairedCost } from './cost.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const chromePath = findChrome()
if (!chromePath) throw new Error('no Chrome executable found (set CHROME_PATH)')
const engines = process.env.ENGINE ? [process.env.ENGINE] : ['html-in-canvas', 'snapdom']
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)

const READY_MS = 30_000
// Two frames let the pointer gate read the new pose, and React commit a press.
const SETTLE_FRAMES = 4
const REST_CALLS_PER_FRAME = 0.05
// The every-frame arm must raycast the post on nearly every frame, or nothing
// asked along the pointer's ray and the rest bound proves nothing.
const EVERY_FRAME_CALLS_PER_FRAME = 0.9

const frames = (page, count) => page.evaluate(async (left) => {
  while (left-- > 0) await new Promise((resolve) => requestAnimationFrame(resolve))
}, count)

async function press(page) {
  await page.evaluate(() => window.__occlusion.blur())
  await page.mouse.down()
  await page.mouse.up()
  // fixed-wait: a press that is rightly blocked changes nothing to wait for.
  await frames(page, SETTLE_FRAMES)
  return page.evaluate(() => window.__occlusion.focused())
}

async function put(page, place) {
  await page.evaluate((place) => window.__occlusion.put(place), place)
  // fixed-wait: the gate reads the new pose on its next frames and reports nothing.
  await frames(page, SETTLE_FRAMES)
}

async function moveTo(page, { x, y }) {
  await page.mouse.move(x, y)
  // fixed-wait: the gate answers a move on its next frames and reports nothing.
  await frames(page, SETTLE_FRAMES)
}

async function measure(page) {
  const { middle, clear, outside } = await page.evaluate(() => ({ middle: window.__occlusion.middle, clear: window.__occlusion.clear, outside: window.__occlusion.outside }))
  const under = () => page.evaluate((at) => window.__occlusion.under(at).join(' over '), middle)
  const out = { clicks: {}, still: {} }
  for (const place of ['front', 'behind', 'beside']) {
    await moveTo(page, outside)
    await put(page, place)
    await moveTo(page, middle)
    out.clicks[place] = { under: await under(), focused: await press(page) }
  }
  await moveTo(page, outside)
  await put(page, 'front')
  await page.evaluate(() => window.__occlusion.optOut(true))
  await moveTo(page, middle)
  out.optedOut = { under: await under(), focused: await press(page) }
  await page.evaluate(() => window.__occlusion.optOut(false))

  await put(page, 'beside')
  await moveTo(page, middle)
  for (const place of ['front', 'beside']) {
    await put(page, place)
    out.still[place] = { under: await under(), focused: await press(page) }
  }

  await put(page, 'front')
  await moveTo(page, clear)
  const hoveredOnCard = await page.evaluate(() => window.__occlusion.hovered())
  await page.mouse.move(middle.x, middle.y)
  await moveTo(page, outside)
  await page.evaluate(() => { window.__occlusion.relayed.length = 0; window.__occlusion.sway(3) })
  await put(page, 'beside')
  out.left = { hoveredOnCard, ...(await page.evaluate(() => ({ hovered: window.__occlusion.hovered(), relayed: window.__occlusion.relayed }))) }
  await page.evaluate(() => window.__occlusion.sway(0))

  await moveTo(page, middle)
  out.cost = await pairedCost(page, middle, frames)
  return out
}

function problems({ engine, wanted, errors, clicks, optedOut, still, left, cost }) {
  const found = errors.map((error) => `page error: ${error}`)
  if (engine !== wanted) found.push(`setup: the page captures with ${engine}`)
  const click = (name, read, under, focused) => {
    if (read.under !== under) found.push(`setup: ${name}: the geometry reads "${read.under}", not "${under}"`)
    else if (read.focused !== focused) found.push(`${name}: a click ${read.focused ? 'focused' : 'did not focus'} the text area`)
  }
  click('post in front', clicks.front, 'post over card', false)
  click('post behind', clicks.behind, 'card over post', true)
  click('post beside', clicks.beside, 'card', true)
  click('post in front, opted out', optedOut, 'post over card', true)
  click('still pointer, post in front', still.front, 'post over card', false)
  click('still pointer, post gone', still.beside, 'card', true)
  if (!left.hoveredOnCard) found.push('setup: the pointer on the card hovered nothing')
  else if (left.hovered || left.relayed.length) found.push(`pointer that left: the card then heard ${left.relayed.join(', ') || 'nothing'}${left.hovered ? ' and stayed hovered' : ''}`)
  const { kept, 'every-frame': everyFrame } = cost.rest.arms
  if (everyFrame.postCallsPerFrame < EVERY_FRAME_CALLS_PER_FRAME) found.push(`setup: with no hits kept, the post was raycast ${everyFrame.postCallsPerFrame} times a frame`)
  if (kept.postCallsPerFrame >= REST_CALLS_PER_FRAME) found.push(`at rest: the post was raycast ${kept.postCallsPerFrame} times a frame`)
  return found
}

const server = await createServer({
  configFile: false,
  root: here,
  logLevel: 'warn',
  plugins: [sourcePatchPlugin('surface-occlusion', sourcePatches, () => ({ fault }))],
  resolve: { alias: sourceAliases(repoRoot) },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
})
let failed = false
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`
  for (const wanted of engines) {
    const browser = await launchChrome({
      executablePath: chromePath, headless: true, defaultViewport: { width: 800, height: 600 }, protocolTimeout: 60_000,
      args: [...WEBGPU_CHROME_ARGS, ...(wanted === 'snapdom' ? [] : ['--enable-features=CanvasDrawElement']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    })
    try {
      const page = await browser.newPage()
      const errors = collectPageErrors(page)
      await page.goto(`${url}?engine=${wanted}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__occlusion?.presentation === 'scene' && window.__occlusion.post && window.__occlusionForget, { timeout: READY_MS })
      const read = { wanted, engine: await page.evaluate(() => window.__occlusion.engine), errors, ...(await measure(page)) }
      const found = problems(read)
      if (found.length) failed = true
      console.log(JSON.stringify({ probe: 'surface-occlusion', chrome: await browser.version(), fault, passed: !found.length, problems: found, ...read }))
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
if (failed) process.exitCode = 1
