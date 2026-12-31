// effects-list — a card that lists several effects lifts and lands with no jump.
//
// One card lists every effect its renderer has and a key ring of the page's own.
// Each case records every page frame of a lift and of a landing
// (instruments/recordPageFrames.mjs) on three.js and on `/gpu`, captured with
// HTML-in-canvas and with snapDOM, and reads the mean level of each 4 px block
// of the card and of the ground around it.
//
// An effect fades over 180 ms, so no two frames in a row may hold more than
// LARGEST_SHARE of the change a block goes through, and the page must look the
// same after the landing as before the lift. The cases:
//
//   lands   the first lift of the page, with every pipeline still to build
//   drops   the render that lands the card also takes every effect off its list
//   retaken the card is asked back into the scene while its effects fade out
//   hangs   the ring's code does not arrive: the card must reach the scene
//           SHORTEST_WAIT_MS later than with every effect at hand and within
//           LONGEST_LIFT_MS, and the ring must fade in when it comes
//   input   a press, a hover and typing reach the card's own elements in the scene
//   throws  one more effect, whose own code throws: it is reported once, no frame
//           of the lift shows it, and the lifted card looks as it does without it
//   order   three.js only: of two effects that cover the card, the last one listed
//           shows, though its code arrives first
//
// throws and order run with HTML-in-canvas alone, since an effect draws from no
// capture. surfaceEffects.test.ts covers the order on /gpu.
//
// FAULT plants one of sourcePatches.mjs and must fail: drops-at-once fails
// drops, waits-forever and no-wait fail hangs, covers-card fails three.js's
// throws, load-order fails order, and no-fade fails every recorded crossing.
// No fault is planted for input or for throws on /gpu.
// EFFECTS_ONLY takes a regex over case names, such as gpu/snapdom/lands, and
// EFFECTS_OUT a folder for the frames. Needs a hardware GPU.
//
// Limits: one machine, headless, at a device scale of 2, one card on a flat
// ground. It checks that the picture changes in steps, not that it is the right one.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries } from '../recordPageFrames.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const fault = process.env.FAULT || null
assert.ok(!fault || Object.hasOwn(faults, fault), `Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
const only = new RegExp(process.env.EFFECTS_ONLY ?? '.')
const framesDir = process.env.EFFECTS_OUT

const BLOCK_PX = 4
const AROUND_PX = 48
// A block that changes by less shows no effect.
const SEEN_LEVELS = 10
// One fade step is at most 50 of 180 ms (edgeLightLaw.ts), 41% where its curve is steepest. A jump is all of it.
const LARGEST_SHARE = 0.6
const FEWEST_LIT_BLOCKS = 40
const PAGE_TOLERANCE = 1
// The 500 ms an effect can hold a lift, and as much again for the capture and the pipelines.
const LONGEST_LIFT_MS = 1000
// Half the wait, since the lift it is compared with also waits for the effects that do arrive.
const SHORTEST_WAIT_MS = 250
// The effects that cover the card differ by 255 levels, less where the card's corners round them off.
const ORDER_TOLERANCE = 20
const COVERS_APART = 200
const FRAMES_AFTER = 40
const RETAKEN_AFTER_FRAMES = 5

// ── the measurement ──

// Runs in the page: serialized, so it reads no module scope.
function createLevelScorer(_reference, { box, block, around }) {
  const left = Math.round(box.x - around)
  const top = Math.round(box.y - around)
  const columns = Math.floor((box.width + 2 * around) / block)
  const rows = Math.floor((box.height + 2 * around) / block)
  return {
    inspect(image) {
      const scale = image.width / innerWidth
      const side = block * scale
      const width = columns * side
      const { data } = image.ctx.getImageData(left * scale, top * scale, width, rows * side)
      const levels = Array.from({ length: columns * rows }, () => 0)
      for (let i = 0; i < data.length; i += 4) {
        const pixel = i / 4
        levels[Math.floor(Math.floor(pixel / width) / side) * columns + Math.floor((pixel % width) / side)] += data[i] + data[i + 1] + data[i + 2]
      }
      return levels.map((sum) => sum / (3 * side * side))
    },
    summarize: () => null,
  }
}

/** The blocks that change, and the largest share of its change that a block goes through between two frames. */
function steps(rows) {
  let lit = 0
  let worst = { share: 0 }
  rows[0].value.forEach((_, index) => {
    const levels = rows.map(({ value }) => value[index])
    const range = Math.max(...levels) - Math.min(...levels)
    if (range < SEEN_LEVELS) return
    lit++
    for (let i = 1; i < levels.length; i++) {
      const share = Math.abs(levels[i] - levels[i - 1]) / range
      if (share > worst.share) worst = { share, index, from: levels[i - 1], to: levels[i], pageFrame: rows[i].pageFrame }
    }
  })
  return { lit, worst }
}

const furthest = (one, other) => one.reduce((most, level, index) => Math.max(most, Math.abs(level - other[index])), 0)

// ── the page ──

const outDir = await mkdtemp(path.join(tmpdir(), 'effects-list-'))
const config = { root: import.meta.dirname, configFile: false, logLevel: 'warn', esbuild: { jsx: 'automatic' }, plugins: [sourcePatchPlugin('effects-list-patches', sourcePatches, () => ({ fault }))] }
await build({ ...config, build: { outDir, emptyOutDir: true, target: 'esnext' } })
const server = await preview({ ...config, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
const base = `http://127.0.0.1:${server.httpServer.address().port}/`
const recorder = platformRecorder()

async function withPage({ renderer, engine, name, added = '' }, drive) {
  const browser = await recorder.launch([...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist', '--force-device-scale-factor=2', '--window-size=600,600', '--hide-scrollbars'])
  try {
    const opened = await recorder.openPage(browser)
    const { page } = opened
    const errors = []
    // What the page reports of the effect that throws. three.js logs the error too, and React Three Fiber reports each one its tree catches.
    const reports = []
    const isBroken = added === 'broken'
    page.on('pageerror', (error) => {
      const text = String(error)
      if (isBroken && text.includes('the effect "broken" threw')) reports.push(text)
      else if (!isBroken || !text.includes('no such node')) errors.push(text)
    })
    page.on('console', (message) => { if (message.type() === 'error' && !isBroken) errors.push(message.text()) })
    const params = new URLSearchParams({ renderer, engine })
    if (added) params.set('with', added)
    if (name === 'hangs') params.set('hang', '')
    await page.goto(`${base}?${params}`)
    await page.waitForFunction(() => window.effectsList)
    assert.equal(await page.evaluate(() => window.effectsList.engine()), engine, 'the page captures with the wrong engine')
    const result = await drive(opened, errors)
    assert.deepEqual(errors, [])
    assert.equal(reports.length, isBroken ? 1 : 0, `the page reported the broken effect ${reports.length} times`)
    return result
  } finally {
    await browser.close()
  }
}

const drawn = (page, count) => page.evaluate((count) => new Promise((resolve) => {
  const step = () => (count-- > 0 ? requestAnimationFrame(step) : resolve())
  step()
}), count)
const reaches = (page, inScene) => page.waitForFunction((inScene) => window.effectsList.isInScene() === inScene, { timeout: 10_000 }, inScene)
const lift = async (page) => {
  await page.evaluate(() => window.effectsList.lift())
  await reaches(page, true)
}
const timeLift = async (page) => {
  const start = performance.now()
  await lift(page)
  return performance.now() - start
}
const land = async (page, options) => {
  await page.evaluate((options) => window.effectsList.land(options), options)
  await reaches(page, false)
}

/** What each case does, one recording for each entry. */
const CASES = {
  lands: { lift, land },
  drops: { lift, land: (page) => land(page, { drops: true }) },
  retaken: {
    lift,
    async retake(page) {
      await page.evaluate(() => window.effectsList.land())
      // fixed-wait: the second lift has to come while the effects fade out.
      await drawn(page, RETAKEN_AFTER_FRAMES)
      assert.ok(await page.evaluate(() => window.effectsList.isInScene()), 'the card had landed before it was asked back')
      await lift(page)
    },
    land,
  },
  hangs: {
    lift,
    arrive: (page) => page.evaluate(() => window.effectsList.release()),
    land,
  },
}

async function record(scenario, acts = CASES[scenario.name]) {
  return withPage(scenario, async (opened, errors) => {
    const { page } = opened
    const box = await page.evaluate(() => window.effectsList.box())
    const crossings = []
    for (const [way, act] of Object.entries(acts)) {
      const { rows, capture } = await recordPageFrames(opened, {
        framesAfter: FRAMES_AFTER,
        pageErrors: errors,
        async drive() {
          // fixed-wait: the recording needs frames from before the change to compare with.
          await drawn(page, 4)
          await act(page)
          // fixed-wait: the fade that follows reports no end and has to be recorded too.
          await drawn(page, FRAMES_AFTER)
        },
        scorerFor: () => ({ context: { box, block: BLOCK_PX, around: AROUND_PX }, createScorer: createLevelScorer }),
      })
      if (framesDir) {
        const folder = path.join(framesDir, scenario.label, way)
        await mkdir(folder, { recursive: true })
        await Promise.all(capture.frames.map((frame) => writeFile(path.join(folder, `${String(frame.index).padStart(3, '0')}.png`), Buffer.from(frame.data, 'base64'))))
      }
      crossings.push({ way, rows })
    }
    return crossings
  })
}

function judgeSteps(crossings) {
  const wrong = []
  for (const { way, rows } of crossings) {
    const { lit, worst } = steps(rows)
    console.log(`     ${way}: ${rows.length} images, ${lit} blocks change, largest step ${(worst.share * 100).toFixed(0)}% (${worst.from?.toFixed(1)} to ${worst.to?.toFixed(1)} in block ${worst.index} on frame ${worst.pageFrame})`)
    if (lit < FEWEST_LIT_BLOCKS) wrong.push(`${way}: only ${lit} blocks change`)
    if (worst.share > LARGEST_SHARE) wrong.push(`${way}: a block goes through ${(worst.share * 100).toFixed(0)}% of its change in one frame`)
  }
  return wrong
}

function judge(crossings) {
  const wrong = judgeSteps(crossings)
  const back = furthest(crossings[0].rows[0].value, crossings.at(-1).rows.at(-1).value)
  if (back > PAGE_TOLERANCE) wrong.push(`the page differs by ${back.toFixed(1)} after the landing`)
  return wrong
}

/** Real input to the card's own elements, while the scene draws it with its effects. */
const checkInput = (scenario) => withPage(scenario, async ({ page }) => {
  const middle = (selector) => page.$eval(selector, (element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return [x + width / 2, y + height / 2]
  })
  // With snapDOM the elements wait off screen while the scene draws them, so
  // their places are read on the page. The risen card moves them by under 3 px.
  const button = await middle('.card button')
  const field = await middle('.card input')
  await lift(page)
  // fixed-wait: the card has to have risen, which reports no end.
  await drawn(page, FRAMES_AFTER)
  await page.mouse.click(...button)
  await page.mouse.click(...field)
  await page.keyboard.type('seven')
  const heard = await page.evaluate(() => ({ ...window.effectsList.heard, focused: document.activeElement?.tagName, inScene: window.effectsList.isInScene() }))
  console.log(`     heard ${JSON.stringify(heard)}`)
  return heard.presses === 1 && heard.hovers >= 1 && heard.note === 'seven' && heard.focused === 'INPUT' && heard.inScene ? [] : [`the card heard ${JSON.stringify(heard)}`]
})

/** A lift with `added` in the card's list, to where its effects have faded in. */
async function lifted(scenario, added) {
  const { value } = await recordWithRetries(scenario.label, () => record({ ...scenario, added }, { lift }))
  return { crossings: value, end: value[0].rows.at(-1).value }
}

/** How long `name`'s first lift takes, and what judge says of its whole recording. */
async function timed(scenario, name) {
  let took = 0
  const acts = { ...CASES[name], lift: async (page) => { took = await timeLift(page) } }
  const { value } = await recordWithRetries(scenario.label, () => record({ ...scenario, name }, acts))
  return { took, wrong: judge(value) }
}

async function checkHangs(scenario) {
  // Recorded too, so that both lifts start with the canvas ready.
  const { took: plain } = await timed(scenario, 'lands')
  const { took, wrong } = await timed(scenario, 'hangs')
  const what = `the card reached the scene after ${took.toFixed(0)} ms, and after ${plain.toFixed(0)} ms with every effect at hand`
  console.log(`     ${what}`)
  return took - plain >= SHORTEST_WAIT_MS && took <= LONGEST_LIFT_MS ? wrong : [...wrong, what]
}

async function checkThrows(scenario) {
  const broken = await lifted(scenario, 'broken')
  const apart = furthest(broken.end, (await lifted(scenario, '')).end)
  console.log(`     the lifted card is ${apart.toFixed(1)} levels off`)
  return [...judgeSteps(broken.crossings), ...(apart <= PAGE_TOLERANCE ? [] : [`the lifted card is ${apart.toFixed(1)} levels off`])]
}

async function checkOrder(scenario) {
  const { end: above } = await lifted(scenario, 'above')
  const wrong = []
  const aboveLast = furthest((await lifted(scenario, 'below,above')).end, above)
  if (aboveLast > ORDER_TOLERANCE) wrong.push(`with above listed last the card is ${aboveLast.toFixed(1)} levels off`)
  const belowLast = furthest((await lifted(scenario, 'above,below')).end, above)
  if (belowLast < COVERS_APART) wrong.push(`with below listed last the card is only ${belowLast.toFixed(1)} levels off`)
  console.log(`     ${aboveLast.toFixed(1)} levels off with above listed last, ${belowLast.toFixed(1)} with below last`)
  return wrong
}

const crosses = (scenario) => recordWithRetries(scenario.label, () => record(scenario)).then(({ value }) => judge(value))
const CHECKS = {
  ...Object.fromEntries(Object.keys(CASES).map((name) => [name, crosses])),
  hangs: checkHangs,
  input: checkInput,
  throws: checkThrows,
  order: checkOrder,
}
const runsIn = ({ renderer, engine, name }) => (name === 'order' ? renderer === 'three' : true) && (name === 'order' || name === 'throws' ? engine === 'html-in-canvas' : true)

const failures = []
let ran = 0
try {
  for (const renderer of ['three', 'gpu']) for (const engine of ['html-in-canvas', 'snapdom']) for (const name of Object.keys(CHECKS)) {
    const label = `${renderer}/${engine}/${name}`
    const scenario = { renderer, engine, name, label }
    if (!only.test(label) || !runsIn(scenario)) continue
    ran++
    console.log(label)
    const wrong = await CHECKS[name](scenario).catch((error) => [error.message])
    console.log(wrong.length ? `FAIL ${wrong.join('; ')}` : 'ok')
    failures.push(...wrong.map((what) => `${label}: ${what}`))
  }
} finally {
  await server.close()
  await rm(outDir, { recursive: true, force: true })
}
assert.ok(ran > 0, 'effects-list: no case ran')
console.log(`[effects-list] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
process.exitCode = failures.length ? 1 : 0
