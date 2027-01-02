import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { decodePng } from '../quality/png.mjs'
import { checkMaterialSweep, sampleLightPositions } from './materialSweep.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const [reference, candidate, output, mode = 'opaque', size = 'desktop', rig = 'softbox', rounds = '4', engine = 'html-in-canvas'] = process.argv.slice(2)
assert.ok(reference && candidate && output, 'Pass the reference origin, candidate origin and output directory')
assert.ok(['opaque', 'glass', 'unlit'].includes(mode), 'Use unlit, opaque or glass for a renderer comparison')
assert.ok(['desktop', 'phone'].includes(size))
assert.ok(['point', 'softbox'].includes(rig))
assert.ok(['html-in-canvas', 'snapdom'].includes(engine))
function fixtureURL(origin) {
  const url = new URL(origin)
  for (const [key, value] of Object.entries({ engine, mode, rig })) url.searchParams.set(key, value)
  url.searchParams.sort()
  return url
}
const urls = { reference: fixtureURL(reference), candidate: fixtureURL(candidate) }
assert.notEqual(urls.reference.origin, urls.candidate.origin, 'Serve the two builds at independent origins')
assert.equal(urls.reference.search, urls.candidate.search, 'Use the same fixture settings in both arms')
const pairs = Number(rounds)
assert.ok(Number.isSafeInteger(pairs) && pairs >= 2 && pairs <= 20)
const viewport = size === 'desktop'
  ? { width: 1280, height: 820, deviceScaleFactor: 2 }
  : { width: 402, height: 654, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
mkdirSync(output, { recursive: true })
const browser = await launchChrome({
  executablePath: requireChrome(), headless: true,
  args: [...WEBGPU_CHROME_ARGS, (engine === 'snapdom' ? '--disable-features=' : '--enable-features=') + 'CanvasDrawElement'],
})
const result = { mode, size, rig, engine, viewport, urls, browser: await browser.version(), blocks: [], images: {} }
const hash = data => createHash('sha256').update(data).digest('hex')
const armImages = new Map()

function compareImage(reference, sample) {
  assert.deepEqual([sample.width, sample.height], [reference.width, reference.height])
  const before = reference.data
  const after = sample.data
  let differentPixels = 0
  let maxChange = 0
  let totalChange = 0
  const examples = []
  for (let offset = 0; offset < before.length; offset += 4) {
    let pixelError = 0
    for (let channel = 0; channel < 4; channel++) {
      const error = Math.abs(before[offset + channel] - after[offset + channel])
      pixelError = Math.max(pixelError, error)
      totalChange += error
    }
    if (!pixelError) continue
    differentPixels++
    maxChange = Math.max(maxChange, pixelError)
    if (examples.length < 6) {
      const index = offset / 4
      examples.push({
        x: index % reference.width, y: Math.floor(index / reference.width),
        reference: [...before.subarray(offset, offset + 4)], observed: [...after.subarray(offset, offset + 4)],
      })
    }
  }
  return { differentPixels, maxChange, meanChange: totalChange / before.length, examples }
}

async function inspect(page, arm) {
  const images = []
  const frames = []
  for (const position of sampleLightPositions) {
    const sample = await page.evaluate(async ([u, v]) => {
      window.layoutTest.setLight(u, v)
      if (!await window.layoutTest.settle()) throw Error('Workspace never settled for pixel sampling')
      const scroll = document.getElementById('studio-scroll')
      const bounds = scroll.getBoundingClientRect()
      const x = Math.max(0, bounds.left)
      const y = Math.max(0, bounds.top)
      const clip = { x, y, width: Math.min(bounds.right, innerWidth) - x, height: Math.min(bounds.bottom, innerHeight) - y }
      return { clip, scrollTop: scroll.scrollTop }
    }, position)
    frames.push({ position, ...sample })
    const png = await page.screenshot({ type: 'png', clip: sample.clip, captureBeyondViewport: false })
    images.push(decodePng(Buffer.from(png)))
  }
  armImages.set(arm, images)
  return {
    size: [images[0].width, images[0].height], frames,
    hashes: images.map(image => hash(image.data)),
    repeat: compareImage(images[0], images[2]),
    betweenSamples: compareImage(images[0], images[1]),
  }
}

function checkSweep({ sweep, keySize, canvas, engine: observedEngine }) {
  assert.equal(keySize === null, rig === 'point')
  checkMaterialSweep(sweep)
  assert.equal(observedEngine, engine)
  const coversViewport = canvas && sweep.size.every((length, axis) => canvas[axis] >= Math.floor(length * viewport.deviceScaleFactor))
  assert.ok(coversViewport, 'WebGPU backing does not cover the visible material area at the requested scale')
  assert.equal(sweep.stampSupport, true, 'The comparison needs GPU timestamps')
}

async function openFixture(page, arm) {
  await page.evaluateOnNewDocument(installPassTimer)
  await page.setViewport(viewport)
  await page.goto(urls[arm].href, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.layoutTest?.diagnostics().accepted.length > 0, { timeout: 26000 })
}

async function measure(arm, block) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    await openFixture(page, arm)
    const measured = await page.evaluate(async ({ mode, block }) => {
      const ui = window.layoutTest
      const firstSceneAt = ui.diagnostics().firstSceneAt
      const sweep = await ui.measureLight(mode, block)
      const { canvas, keySize } = ui.diagnostics()
      return { firstSceneAt, keySize, engine: ui.result.engine, canvas, sweep }
    }, { mode, block })
    result.blocks.push({ arm, block, ...measured })
    checkSweep(measured)
    if (!armImages.has(arm)) result.images[arm] = await inspect(page, arm)
    assert.deepEqual(errors, [])
  } catch (error) {
    result.failedAttempt = { arm, block, requestedUrl: urls[arm].href, currentUrl: page.url(), errors }
    throw error
  } finally {
    await page.close()
  }
}

function compareArms(images) {
  const before = armImages.get('reference')
  const after = armImages.get('candidate')
  assert.deepEqual(images.reference.frames, images.candidate.frames, 'The material sample geometry changed between builds')
  return before.map((image, index) => compareImage(image, after[index]))
}

try {
  for (let block = 0; block < pairs; block++) {
    const order = block % 2 === 0 ? ['reference', 'candidate'] : ['candidate', 'reference']
    for (const arm of order) await measure(arm, block)
  }
  result.images.differences = compareArms(result.images)
  for (let i = 0; i < pairs; i++) {
    const [first, second] = result.blocks.slice(2 * i, 2 * i + 2)
    assert.deepEqual(first.canvas, second.canvas)
    assert.deepEqual(first.sweep.visible, second.sweep.visible)
    assert.deepEqual([...first.sweep.accepted].sort(), [...second.sweep.accepted].sort())
  }
  assert.equal(result.images.reference.repeat.differentPixels, 0, 'Reference changed when the light returned to its first position')
  assert.equal(result.images.candidate.repeat.differentPixels, 0, 'Candidate changed when the light returned to its first position')
  assert.ok(result.images.differences.every(image => image.differentPixels === 0), 'Material pixels differ between the two builds')
  const shouldRespond = mode === 'opaque' || mode === 'glass'
  for (const arm of [result.images.reference, result.images.candidate]) {
    assert.equal(arm.betweenSamples.differentPixels > 0, shouldRespond, 'Unexpected visual response to light in this layout')
  }
} catch (error) {
  result.failure = String(error)
  throw error
} finally {
  try {
    if (browser.connected) await browser.close()
  } finally {
    writeFileSync(path.join(output, [engine, size, mode, rig].join('-') + '.json'), JSON.stringify(result, null, 2))
  }
}
