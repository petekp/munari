// finish-cost — what a change to finishes costs the GPU per frame, against main.
//
//   npm run probe:finish-cost                        this tree against its merge base with origin/main
//   npm run probe:finish-cost -- <ref>               this tree against another commit
//   npm run probe:finish-cost -- --finish wax-candle   one more case, a flat card with that preset
//
// It builds both sides from source, with this tree's dependencies, and draws four
// copies of the same cards in one page load: the base, the base again, this
// tree, and the base with cards 10 % larger. turns.mjs says how they take turns.
// The cases are a flat card, a curled card, glass, and a grid of 12.
//
// Each figure is a change in percent of the base's GPU time per frame. The range
// beside it is a 95 % interval over the page loads or over the groups of frames,
// whichever is wider, because loads can differ by more than groups do.
//
// A change of 1 to 3 % on one card alone says little. One small change to the
// room's light formula, in the same place in every finish, made a paper card
// 2.5 % cheaper and a brushed aluminum card 3.4 % dearer (M2, 2026-12-26).
// Look for the same direction in several cases.
//
// The run fails when the base's two copies differ in picture or in cost, when
// the larger card's cost does not show, and on an untimed render pass or a page
// error. It never fails on what the change costs. A case the base has no finish
// for is skipped by name.
//
// The machine is quiet while no other program averages more than 30 % of one
// core over 5 seconds, and no virtual machine or Simulator is up at any CPU use
// (quietMachine.mjs). Each page load waits for a quiet
// machine, and a load that another program overlapped is thrown out by the
// clock and measured again, whatever its numbers say. When waiting and thrown
// out loads have taken 5 minutes in all, the run names the programs and exits
// 75, so a shared GPU goes back to whoever waits for it.
//
// Each finished case is saved in out/. The same command on the same commits,
// Mac and Chrome shows it again and goes on at the first missing case. A case
// that cannot be trusted is saved too, so a second run does not hide it.
// With uncommitted changes, or under a fault, nothing is saved or reused.
//
// FINISH_COST_FAULT=no-planted-cost draws the larger card at the normal size,
// so the run must fail.
//
// FINISH_COST_RENDERERS (gpu,three), FINISH_COST_CASES (flat,curl,glass,grid),
// FINISH_COST_LOADS (4) and FINISH_COST_GROUPS (20) make a run shorter. A full
// run takes about 30 minutes. Needs macOS and a hardware GPU that nothing else uses.
//
// It leaves out:
// - Vertex uploads and main-thread time, so a card that keeps bending costs more
//   than this says.
// - A canvas at its normal size. These have 9 times the pixels of a normal one
//   at a device scale of 2, because the GPU idles through most of a normal
//   frame and lowers its clock. Work per pixel counts for more here and work
//   per vertex for less. The percentages carry over better than the milliseconds.
// - Safari, and every GPU but this one.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { release, tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { build, preview } from 'vite'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { mean, widerInterval } from '../meanInterval.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { sourceAliases } from '../sourceAliases.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { faultGate } from './faults.mjs'
import { inWords, watchMachine } from './quietMachine.mjs'
import { savedCases } from './savedCases.mjs'
import { installTurns } from './turns.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { finish: { type: 'string' } } })
const listOf = (value) => value.split(',').filter(Boolean)
const RENDERERS = listOf(process.env.FINISH_COST_RENDERERS ?? 'gpu,three')
const CASES = [...listOf(process.env.FINISH_COST_CASES ?? 'flat,curl,glass,grid'), ...(options.finish ? [options.finish] : [])]
const LOADS = Number(process.env.FINISH_COST_LOADS ?? '4')
const GROUPS = Number(process.env.FINISH_COST_GROUPS ?? '20')
const FAULT = process.env.FINISH_COST_FAULT
assert.ok(!FAULT || Object.hasOwn(faultGate.faults, FAULT), `FINISH_COST_FAULT must be one of ${Object.keys(faultGate.faults).join(', ')}`)
assert.ok(LOADS >= 2 && GROUPS >= 2, 'a range needs at least 2 loads of 2 groups')
assert.equal(process.platform, 'darwin', 'the check for a quiet machine reads the ps of macOS')

const ARMS = ['base', 'baseAgain', 'tree', 'larger']
const RENDERER_NAMES = { gpu: '/gpu', three: 'three.js' }
const LARGER_AREA = FAULT === 'no-planted-cost' ? 1 : 1.1
const DEVICE_SCALE = 6
const WARM_GROUPS = 3
// Two copies of one build differed by at most 1.0 % over 4 loads, and by 3.8 % in a single load (M2, 2026-12-27 and 2026-12-26).
const SAME_BUILD_PERCENT = 2
const LOST_MINUTES = 5
// sysexits.h calls 75 a temporary failure: the same command can succeed later.
const EXIT_NOT_FINISHED = 75

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
const baseCommit = git('rev-parse', '--verify', `${positionals[0] ?? git('merge-base', 'origin/main', 'HEAD')}^{commit}`)

const scratch = mkdtempSync(path.join(tmpdir(), 'finish-cost-'))
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
process.on('SIGTERM', () => process.exit(143))

/** The base's sources, beside this tree's installed dependencies. */
function checkOutBase() {
  const folder = path.join(scratch, 'base')
  mkdirSync(folder)
  const archive = path.join(scratch, 'base.tar')
  git('archive', '--output', archive, baseCommit, 'packages', 'registry', 'tsconfig.json')
  execFileSync('tar', ['-xf', archive, '-C', folder])
  symlinkSync(path.join(repoRoot, 'node_modules'), path.join(folder, 'node_modules'))
  return folder
}

const site = path.join(scratch, 'site')
const viteConfig = { root: here, configFile: false, logLevel: 'warn', esbuild: { jsx: 'automatic' } }
const buildSide = (name, folder) => build({
  ...viteConfig,
  base: './',
  resolve: {
    alias: [
      { find: '../../registry/finishes/finishes', replacement: path.join(folder, 'registry', 'finishes', 'finishes.ts') },
      ...Object.entries(sourceAliases(folder)).map(([find, replacement]) => ({ find, replacement })),
    ],
  },
  build: { outDir: path.join(site, name), emptyOutDir: true, target: 'esnext', rollupOptions: { input: RENDERERS.map((renderer) => path.join(here, `${renderer}.html`)) } },
})

const COPIES_PAGE = `<!doctype html><title>finish-cost</title><link rel="icon" href="data:,">
<style>body{margin:0;display:grid;grid-template-columns:680px 680px}iframe{border:0;width:680px;height:460px}</style>`

/** The largest difference between the pictures of two copies, in levels of 255. */
async function pictureDifference(page, first, second) {
  const png = await page.screenshot({ encoding: 'base64' })
  return page.evaluate(async (png, names) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const scale = image.width / innerWidth
    const [a, b] = names.map((name) => {
      const { left, top, width, height } = document.querySelector(`iframe[name="${name}"]`).getBoundingClientRect()
      const context = new OffscreenCanvas(width * scale, height * scale).getContext('2d')
      context.drawImage(image, -left * scale, -top * scale)
      return context.getImageData(0, 0, width * scale, height * scale).data
    })
    return a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0)
  }, png, [first, second])
}

/** One page load: its groups and, from the first load, the picture's difference; null when the base has no such finish. */
async function measureLoad(url, renderer, name, load) {
  const browser = await launchChrome({
    executablePath: requireChrome(),
    headless: true,
    defaultViewport: null,
    protocolTimeout: 60_000,
    args: [...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist', '--force-device-scale-factor=2', '--window-size=1360,1020', '--enable-webgpu-developer-features'],
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.evaluateOnNewDocument(installPassTimer)
    await page.evaluateOnNewDocument((scale) => {
      if (window !== top) Object.defineProperty(window, 'devicePixelRatio', { get: () => scale, configurable: true })
    }, DEVICE_SCALE)
    await page.goto(url)
    const frames = {}
    for (const arm of ARMS.map((_, i) => ARMS[(i + load) % ARMS.length])) {
      const query = new URLSearchParams({ case: name, area: String(arm === 'larger' ? LARGER_AREA : 1) })
      const element = await page.evaluateHandle((src, arm) => {
        const frame = document.createElement('iframe')
        frame.name = arm
        frame.src = src
        document.body.append(frame)
        return frame
      }, `${arm === 'tree' ? 'tree' : 'base'}/${renderer}.html?${query}`, arm)
      frames[arm] = await element.contentFrame()
    }
    const cards = {}
    try {
      for (const arm of ARMS) cards[arm] = await (await frames[arm].waitForFunction(() => window.finishCost && { count: window.finishCost.cards })).jsonValue()
      assert.ok(cards.tree.count > 0, `this tree has no case or finish preset named ${name}`)
      if (cards.base.count === 0) return null
      for (const arm of ARMS) await frames[arm].waitForFunction(() => window.finishCost.ready())
    } catch (error) {
      throw errors.length ? new Error(`the page logged ${errors[0]}`, { cause: error }) : error
    }

    await page.evaluate(installTurns, ARMS)
    for (let i = 0; i < WARM_GROUPS; i++) await page.evaluate(() => window.turns.group(0))
    let pictureLevels
    if (load === 0) {
      await page.evaluate(() => window.turns.drawAll(0.62))
      const same = await pictureDifference(page, 'base', 'baseAgain')
      assert.ok(same <= 1, `the base's two copies draw pictures up to ${same} levels apart`)
      pictureLevels = await pictureDifference(page, 'base', 'tree')
    }
    const groups = []
    for (let i = 0; i < GROUPS; i++) {
      const group = await page.evaluate((start) => window.turns.group(start), i)
      for (const arm of ARMS) {
        assert.ok(group[arm].isTimed && group[arm].passes > 0, `render passes of ${arm} went untimed`)
        assert.equal(group[arm].frames, group[arm].asked, `${arm} did not draw one frame for each one asked for`)
      }
      groups.push(group)
    }
    assert.deepEqual(errors, [], 'the page logged errors')
    return { groups, pictureLevels }
  } finally {
    await browser.close()
  }
}

class MachineNotQuiet extends Error {}

let lostMs = 0
/** Counts time another program took from the run, and ends the run when that is too much. */
function lose(ms, busy) {
  lostMs += ms
  if (lostMs >= LOST_MINUTES * 60_000) throw new MachineNotQuiet(`other programs took ${LOST_MINUTES} minutes from this run, at last ${inWords(busy)}`)
}

async function waitUntilQuiet(machine) {
  for (;;) {
    const { start, end, busy } = await machine.nextSpell()
    if (!busy.length) return
    console.log(`  waiting for ${inWords(busy)}`)
    lose(end - start, busy)
  }
}

/** Every load of one case, each measured on a quiet machine; null when the base has no such finish. */
async function measureCase(machine, url, renderer, name) {
  const loads = []
  let pictureLevels
  while (loads.length < LOADS) {
    await waitUntilQuiet(machine)
    const start = performance.now()
    const measured = await measureLoad(url, renderer, name, loads.length)
    const end = performance.now()
    if (!measured) return null
    await machine.nextSpell()
    const busy = machine.busyDuring(start, end)
    if (busy.length) {
      console.log(`  measuring a load again: ${inWords(busy)} ran beside it`)
      lose(end - start, busy)
      continue
    }
    pictureLevels ??= measured.pictureLevels
    loads.push(measured.groups)
  }
  return { measuredAt: new Date().toISOString(), pictureLevels, loads }
}

/** Prints one case and returns why it cannot be trusted, or null. */
function report(label, { measuredAt, pictureLevels, loads }, isSaved) {
  const baseOf = (group) => (group.base.ms + group.baseAgain.ms) / 2
  const all = loads.flat()
  const baseMs = mean(all.map(baseOf))
  const change = (valueOf) => {
    const { mean: center, low, high, over } = widerInterval(loads.map((groups) => groups.map((group) => 100 * valueOf(group) / baseMs)))
    const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`
    return { center, low, high, text: `${signed(center)} % (${signed(low)} to ${signed(high)}, over ${over})` }
  }
  const tree = change((group) => group.tree.ms - baseOf(group))
  const same = change((group) => group.baseAgain.ms - group.base.ms)
  const larger = change((group) => group.larger.ms - baseOf(group))
  const passes = (arm) => mean(all.map((group) => group[arm].passes)).toFixed(1)
  console.log(`  ${label}${isSaved ? `, saved ${measuredAt}` : ''}: this tree's picture is up to ${pictureLevels} levels of 255 from the base's`)
  console.log(`    base                ${baseMs.toFixed(2)} ms a frame in ${passes('base')} render passes`)
  console.log(`    this tree           ${tree.text}, in ${passes('tree')} render passes`)
  console.log(`    base again          ${same.text}`)
  console.log(`    base, 10 % larger   ${larger.text}`)
  const sameBuildDiffers = (same.low > 0 || same.high < 0) && Math.abs(same.center) >= SAME_BUILD_PERCENT
  if (sameBuildDiffers) return `the base's two copies differ by ${same.text}`
  if (larger.low <= 0) return `the cost of a 10 % larger card does not show: ${larger.text}`
  return null
}

/** The Mac, its system and its Chrome, which a saved case has to share. */
function machineConditions() {
  const [, hardware] = execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8' }).match(/"IOPlatformUUID" = "([^"]+)"/) ?? []
  assert.ok(hardware, 'macOS did not name its hardware, so a saved case could come from another Mac')
  return { hardware, system: release(), chrome: execFileSync(requireChrome(), ['--version'], { encoding: 'utf8' }).trim() }
}

const isEdited = git('status', '--porcelain') !== ''
const saved = isEdited || FAULT ? null : savedCases(path.join(here, 'out'), { tree: git('rev-parse', 'HEAD^{tree}'), base: baseCommit, loads: LOADS, groups: GROUPS, ...machineConditions() })

const verdicts = []
let notFinished = null
await buildSide('base', checkOutBase())
await buildSide('tree', repoRoot)
writeFileSync(path.join(site, 'index.html'), COPIES_PAGE)
const server = await preview({ ...viteConfig, build: { outDir: site }, preview: { host: '127.0.0.1', port: 0 } })
const machine = await watchMachine()
try {
  console.log(`The base is ${baseCommit.slice(0, 8)} (${positionals[0] ?? 'where this branch left origin/main'}). This tree is ${git('rev-parse', '--short=8', 'HEAD')}${isEdited ? ' with uncommitted changes' : ''}`)
  console.log(`${LOADS} page loads a case, ${GROUPS} groups a load`)
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`
  measuring: for (const renderer of RENDERERS) {
    for (const name of CASES) {
      const label = `${RENDERER_NAMES[renderer]} ${name}`
      try {
        const earlier = saved?.read(label) ?? null
        const measured = earlier ?? await measureCase(machine, url, renderer, name)
        if (!measured) {
          console.log(`  ${label}: skipped, because the base has no finish preset ${name}`)
          continue
        }
        if (!earlier) saved?.save(label, measured)
        verdicts.push({ label, failure: report(label, measured, earlier !== null) })
      } catch (error) {
        if (error instanceof MachineNotQuiet) {
          notFinished = `NOT FINISHED at ${label}: ${error.message}. ${saved ? `The same command goes on there; finished cases are in ${path.relative(repoRoot, saved.folder)}` : 'Nothing was saved'}`
          break measuring
        }
        verdicts.push({ label, failure: failureOf(error) })
      }
    }
  }
} finally {
  machine.stop()
  await server.close()
}
writeFaultReport(FAULT, verdicts)
const failed = verdicts.filter(({ failure }) => failure)
for (const { label, failure } of failed) console.error(`FAIL ${label}: ${failure}`)
if (notFinished) {
  console.error(notFinished)
  process.exitCode = EXIT_NOT_FINISHED
} else if (failed.length || !verdicts.length) process.exitCode = 1
else console.log('Every case can be trusted: the base matched itself, and the larger card cost more.')
