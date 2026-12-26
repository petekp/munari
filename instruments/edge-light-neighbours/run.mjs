// edge-light-neighbours — a card's outer glow leaves the face of every
// neighbour level while a card lifts into the scene and lands on the page.
//
// The canvas lies above the page, so the glow of a card in the scene also fell
// on the face of a neighbour still on the page: 40.5 of 255, 8 px in from a
// corner, on a face of 27. The neighbour's lift took it away in one frame and
// its landing brought it back (three.js and /gpu, m2, 2026-12-25).
//
// Four plain cards stand around the key light. Each case records every page
// frame of a lift and of a landing (instruments/recordPageFrames.mjs), and reads
// the mean level of each 4 px block of the faces and of the ground. A neighbour
// with no light of its own must keep its face's color within LEVEL_TOLERANCE on
// every frame. A neighbour that moves must also leave the ground beside it
// level, and the glow must still light the ground. Once everything rests, the
// canvas must submit nothing more.
//
// In two more cases the page moves or restyles a neighbour while the canvas rests.
// Every frame must match the frame before the change or the one long after it:
// anything else shows a glow cut for where the card used to be.
//
// FAULT=late draws those changes a frame late, so both cases must fail.
// FAULT=uncut builds the library with no cuts, as it was, so every case but the one
// whose neighbours are all in the scene and those two must fail.
//
// NEIGHBOURS_ONLY takes a regex over case names, such as gpu/near, and
// NEIGHBOURS_OUT a folder for the frames. Needs a hardware GPU.
//
// Limits: one machine, headless, at a device scale of 2, on one flat face and
// one flat ground. The blocks that a card's outline crosses are not judged.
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
const only = new RegExp(process.env.NEIGHBOURS_ONLY ?? '.')
const framesDir = process.env.NEIGHBOURS_OUT
const FACE_LEVEL = (0x1b + 0x1b + 0x1d) / 3
const GROUND_LEVEL = (0x0b + 0x0b + 0x0c) / 3
// The glow's dither is half a level each way, and an 8-bit frame rounds by as much.
const LEVEL_TOLERANCE = 1
// Enough to see: the fault reads 13 levels.
const LIT_GROUND = 5
// The light fades for 180 ms, and a landing waits for it (edgeLightLaw.ts).
const FRAMES_AFTER = 40

/** `lit` cards have a light, `scene` ones start in the scene, and `move` crosses and comes back. */
const CASES = [
  { name: 'near', lit: 'a', scene: 'a', move: 'b' },
  { name: 'below', lit: 'a', scene: 'a', move: 'c' },
  { name: 'across', lit: 'a', scene: 'a', move: 'd' },
  { name: 'lit-card', lit: 'a', scene: '', move: 'a' },
  { name: 'round', lit: 'a', scene: 'a', move: 'b', radius: '40px' },
  { name: 'later-card-lit', lit: 'd', scene: 'd', move: 'c' },
  { name: 'starts-in-scene', lit: 'a', scene: 'ab', move: 'b' },
  { name: 'all-in-scene', lit: 'a', scene: 'abcd', move: 'a' },
  { name: 'page-moves', lit: 'a', scene: 'a', change: 'moves' },
  { name: 'page-restyles', lit: 'a', scene: 'a', change: 'restyles' },
]

// ── the measurement ──

// Runs in the page: serialized, so it reads no module scope.
function createLevelScorer(_reference, { boxes }) {
  const BLOCK = 4
  const CLEAR = 1.5
  const outside = ({ x, y, width, height, radius }, px, py) => {
    const qx = Math.abs(px - x - width / 2) - width / 2 + radius
    const qy = Math.abs(py - y - height / 2) - height / 2 + radius
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
  }
  const blocks = []
  const [first] = boxes
  const last = boxes.at(-1)
  // Whole CSS px, so a block is whole pixels of the image: a page slot can stand a hair off one.
  for (let y = Math.max(Math.round(first.y) - 40, 0); y < last.y + last.height + 40; y += BLOCK) {
    for (let x = Math.max(Math.round(first.x) - 40, 0); x < last.x + last.width + 40; x += BLOCK) {
      const corners = [[x, y], [x + BLOCK, y], [x, y + BLOCK], [x + BLOCK, y + BLOCK]]
      const face = boxes.find((box) => corners.every(([px, py]) => outside(box, px, py) <= -CLEAR))
      const isGround = boxes.every((box) => corners.every(([px, py]) => outside(box, px, py) >= CLEAR))
      if (face || isGround) blocks.push({ x, y, region: face ? face.id : 'ground' })
    }
  }
  return {
    inspect(image) {
      const scale = image.width / innerWidth
      const end = blocks.at(-1)
      if ((end.y + BLOCK) * scale > image.height) throw new Error(`edge-light-neighbours: the image ends above the last block, at ${image.height / scale} px`)
      const side = BLOCK * scale
      const { data, width } = image.ctx.getImageData(0, 0, image.width, image.height)
      const regions = {}
      for (const { x, y, region } of blocks) {
        let sum = 0
        for (let row = 0; row < side; row++) for (let column = 0; column < side; column++) {
          const i = ((y * scale + row) * width + x * scale + column) * 4
          sum += data[i] + data[i + 1] + data[i + 2]
        }
        ;(regions[region] ??= []).push([x, y, sum / (3 * side * side)])
      }
      return regions
    },
    summarize: () => null,
  }
}

/** The block of `region` that differs most from `expected(index)`, over the frames. */
function furthest(rows, region, expected) {
  let worst = { by: 0 }
  rows.forEach(({ value, pageFrame }, index) => value[region].forEach(([x, y, level], block) => {
    const wanted = expected(index, block)
    if (Math.abs(level - wanted) > Math.abs(worst.by)) worst = { by: level - wanted, level, x, y, pageFrame }
  }))
  return worst
}

const told = ({ by, x, y, pageFrame }) => (by === 0 ? '0' : `${by.toFixed(1)} at ${x},${y} on frame ${pageFrame}`)

// ── the page ──

const outDir = await mkdtemp(path.join(tmpdir(), 'edge-light-neighbours-'))
const config = { root: import.meta.dirname, configFile: false, logLevel: 'warn', esbuild: { jsx: 'automatic' }, plugins: [sourcePatchPlugin('edge-light-neighbours-patches', sourcePatches, () => ({ fault }))] }
await build({ ...config, build: { outDir, emptyOutDir: true, target: 'esnext' } })
const server = await preview({ ...config, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
const base = `http://127.0.0.1:${server.httpServer.address().port}/`
const recorder = platformRecorder()

async function record(renderer, { name, lit, scene, move, change, radius = '14px' }) {
  const label = `${renderer}/${name}`
  const browser = await recorder.launch([...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist', '--force-device-scale-factor=2', '--window-size=600,600', '--hide-scrollbars'])
  try {
    const opened = await recorder.openPage(browser)
    const { page } = opened
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.evaluateOnNewDocument(() => {
      const { submit } = GPUQueue.prototype
      window.submissions = 0
      GPUQueue.prototype.submit = function (commands) {
        window.submissions++
        return submit.call(this, commands)
      }
    })
    await page.goto(`${base}?${new URLSearchParams({ renderer, lit, scene, radius })}`)
    const settle = (inScene) => page.waitForFunction((inScene) => window.neighbours?.isSettled(inScene), { timeout: 30_000 }, inScene)
    const drawn = (count) => page.evaluate((count) => new Promise((resolve) => {
      const step = () => (count-- > 0 ? requestAnimationFrame(step) : resolve())
      step()
    }), count)
    await settle(scene)
    await page.evaluate(() => window.neighbours.moveLight())
    // fixed-wait: the light's fade reports no end, and has to be over before the first recorded frame.
    await drawn(FRAMES_AFTER)
    const boxes = await page.evaluate(() => window.neighbours.boxes())
    const starts = scene.includes(move)
    const others = [...scene].filter((id) => id !== move).join('')
    const cross = (inScene) => ({
      way: inScene ? 'lift' : 'landing',
      async act() {
        await page.evaluate((id, on) => window.neighbours.setInScene(id, on), move, inScene)
        await settle(inScene ? others + move : others)
      },
    })
    const steps = change ? [{ way: 'change', act: () => page.evaluate((name) => window.neighbours.change(name), change) }] : [cross(!starts), cross(starts)]
    const crossings = []
    for (const { way, act } of steps) {
      const crossing = await recordPageFrames(opened, {
        framesAfter: FRAMES_AFTER,
        pageErrors: errors,
        async drive() {
          // fixed-wait: the recording needs frames from before the crossing to compare with.
          await drawn(4)
          await act()
          // fixed-wait: a change after the crossing, while the light fades, has to be recorded too.
          await drawn(FRAMES_AFTER)
        },
        scorerFor: () => ({ context: { boxes }, createScorer: createLevelScorer }),
      })
      if (framesDir) {
        const folder = path.join(framesDir, label, way)
        await mkdir(folder, { recursive: true })
        await Promise.all(crossing.capture.frames.map((frame) => writeFile(path.join(folder, `${String(frame.index).padStart(3, '0')}.png`), Buffer.from(frame.data, 'base64'))))
      }
      crossings.push({ way, rows: crossing.rows })
    }
    const before = await page.evaluate(() => window.submissions)
    assert.ok(before > 0, `${label}: the page submitted nothing to the GPU`)
    // fixed-wait: a canvas that wrongly keeps drawing shows it only over time.
    await drawn(FRAMES_AFTER)
    const idle = await page.evaluate(() => window.submissions) - before
    assert.deepEqual(errors, [])
    return { crossings, idle }
  } finally {
    await browser.close()
  }
}

function judge({ lit, move }, { rows }) {
  const wrong = []
  const seen = []
  for (const id of 'abcd') {
    const step = furthest(rows, id, (index, block) => rows[Math.max(index - 1, 0)].value[id][block][2])
    if (lit.includes(id)) continue
    const off = furthest(rows, id, () => FACE_LEVEL)
    seen.push(`${id} off by ${told(off)}, largest step ${told(step)}`)
    if (Math.abs(off.by) > LEVEL_TOLERANCE) wrong.push(`the face of ${id} is ${told(off)}`)
  }
  const groundStep = furthest(rows, 'ground', (index, block) => rows[Math.max(index - 1, 0)].value.ground[block][2])
  const glow = furthest(rows, 'ground', () => GROUND_LEVEL)
  seen.push(`ground lit by ${told(glow)}, largest step ${told(groundStep)}`)
  if (glow.by < LIT_GROUND) wrong.push(`the ground is lit by ${told(glow)} at most`)
  if (!lit.includes(move) && Math.abs(groundStep.by) > LEVEL_TOLERANCE) wrong.push(`the ground steps by ${told(groundStep)}`)
  return { wrong, seen }
}

/** A change to the page shows in one step: every frame is the one before it or the one it ends on. */
function judgeChange({ rows }) {
  const regions = Object.keys(rows[0].value)
  const settled = rows.at(-1)
  const apart = (row, from) => regions
    .map((region) => furthest([row], region, (_, block) => from.value[region][block][2]))
    .reduce((worst, other) => (Math.abs(other.by) > Math.abs(worst.by) ? other : worst))
  const between = rows
    .map((row) => [apart(row, rows[0]), apart(row, settled)].reduce((least, other) => (Math.abs(other.by) < Math.abs(least.by) ? other : least)))
    .reduce((worst, other) => (Math.abs(other.by) > Math.abs(worst.by) ? other : worst))
  const whole = apart(settled, rows[0])
  const wrong = []
  if (Math.abs(whole.by) < LIT_GROUND) wrong.push(`the page changed by ${told(whole)} at most`)
  if (Math.abs(between.by) > LEVEL_TOLERANCE) wrong.push(`a frame shows neither the page before nor after, by ${told(between)}`)
  return { wrong, seen: [`changed by ${told(whole)}, furthest from both ends ${told(between)}`] }
}

const failures = []
let ran = 0
try {
  for (const renderer of ['three', 'gpu']) for (const scenario of CASES) {
    const label = `${renderer}/${scenario.name}`
    if (!only.test(label)) continue
    ran++
    const { value: { crossings, idle }, refusals } = await recordWithRetries(label, () => record(renderer, scenario))
    for (const crossing of crossings) {
      const { wrong, seen } = scenario.change ? judgeChange(crossing) : judge(scenario, crossing)
      console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${label} ${crossing.way}, ${crossing.rows.length} images, ${refusals} refused: ${seen.join('; ')}`)
      failures.push(...wrong.map((what) => `${label} ${crossing.way}: ${what}`))
    }
    if (idle > 0) failures.push(`${label}: ${idle} submissions while nothing changed`)
  }
} finally {
  await server.close()
  await rm(outDir, { recursive: true, force: true })
}
assert.ok(ran > 0, 'edge-light-neighbours: no case ran')
console.log(`[edge-light-neighbours] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
process.exitCode = failures.length ? 1 : 0
