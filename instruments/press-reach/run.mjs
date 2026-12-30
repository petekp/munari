// Press reach probe — a real press or move beside a drawn card reaches the page
// element that is seen there (decisions.md #33).
// Run: npm run probe:press-reach
//
// A canvas in `pointerMode="surfaces"` covers the page, and a mouse rests on a card
// it draws. On each binding, capture engine and pointer route, a finger taps a button
// away from the card, and then the mouse moves once onto a button beside it. Each
// button must hear its own press or hover. On 2026-12-30 both failed on every relay
// route, and unit tests cannot see it, because only a browser hit-tests a `clip-path`.
//
// It also prints what stands under the mouse after each of six frames once the card
// has moved away or gone, and does not judge that. The finger is emulated.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourceAliases } from '../sourceAliases.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const ON_CARD = { x: 300, y: 140 }
const BESIDE = { x: 390, y: 140 }
const BELOW = { x: 220, y: 400 }

const browser = await launchChrome({ executablePath: findChrome(), headless: true, args: [...CAPTURE_CHROME_ARGS, '--enable-unsafe-swiftshader'] })
const server = await createServer({
  configFile: false,
  root: here,
  logLevel: 'warn',
  resolve: { alias: sourceAliases(repoRoot) },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, here] } },
})
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}/`

const problems = []

async function openWithMouseOnCard(query) {
  const page = await browser.newPage()
  page.on('pageerror', (error) => problems.push(`${query}: page error: ${error}`))
  await page.setViewport({ width: 900, height: 600, hasTouch: true })
  await page.goto(`${base}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__reach?.presentation === 'scene', { timeout: 15_000 })
  await page.mouse.move(ON_CARD.x - 8, ON_CARD.y)
  await page.mouse.move(ON_CARD.x, ON_CARD.y, { steps: 3 })
  await page.waitForFunction(() => window.__reach.scene.includes('html over'), { timeout: 5_000 })
  await page.evaluate(() => { window.__reach.heard.length = 0 })
  return page
}

const heardOn = (page, name) => page.evaluate((on) => window.__reach.heard.filter((event) => event.on === on).map(({ type }) => type), name)

async function tapBelow(page) {
  await page.touchscreen.tap(BELOW.x, BELOW.y)
  await page.waitForFunction(() => window.__reach.heard.some(({ type }) => type === 'click'), { timeout: 2_000 }).catch(() => {})
  const heard = await heardOn(page, 'below')
  return { ok: ['pointerdown', 'pointerup', 'click'].every((type) => heard.includes(type)), said: heard.join(' ') || 'nothing' }
}

async function moveBeside(page) {
  await page.mouse.move(BESIDE.x, BESIDE.y)
  await page.waitForFunction(() => window.__reach.heard.some(({ type }) => type === 'pointermove'), { timeout: 2_000 }).catch(() => {})
  const heard = await heardOn(page, 'beside')
  // The browser may send a second move by itself, so only the first says where the hand's move went.
  const firstMoveOn = await page.evaluate(() => window.__reach.heard.find(({ type }) => type === 'pointermove')?.on)
  return { ok: firstMoveOn === 'beside' && heard.includes('pointerover'), said: `first move on ${firstMoveOn}; the button heard ${heard.join(' ') || 'nothing'}` }
}

const under = (page, next) => page.evaluate(async ({ x, y }, next) => {
  window.__reach.show(next)
  return (await window.__reach.watch(x, y, 6)).join(' ')
}, ON_CARD, next)

const cases = {
  'a tap on the button below': tapBelow,
  'one move onto the button beside': moveBeside,
  'under the mouse after the card moves': async (page) => ({ ok: true, said: await under(page, 'moved') }),
  'under the mouse after the card unmounts': async (page) => ({ ok: true, said: await under(page, 'gone') }),
}

try {
  for (const binding of ['three', 'gpu']) for (const engine of ['native', 'snapdom']) for (const route of ['auto', 'relay']) {
    const query = `binding=${binding}&engine=${engine}&route=${route}`
    console.log(`\n${query}`)
    for (const [name, act] of Object.entries(cases)) {
      const page = await openWithMouseOnCard(query)
      const { ok, said } = await act(page)
      await page.close()
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${said}`)
      if (!ok) problems.push(`${query}: ${name}: ${said}`)
    }
  }
} finally {
  await browser.close()
  await server.close()
}
if (problems.length > 0) {
  console.error(`\npress-reach FAILED (${problems.length})\n${problems.map((problem) => `  - ${problem}`).join('\n')}`)
  process.exitCode = 1
} else console.log('\npress-reach PASSED')
