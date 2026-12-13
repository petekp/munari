// Room opening — a first visit to a room scene (Workspace, Glass, Explode) on a
// slow connection, the room's sibling of run.mjs's postcard-slow-network case.
//
// The law (docs/loading/decisions.md D3): a room that has not landed is
// revealed at its late notice, 4 s after ThreeRoomStage's <Loading> mounts.
// At 100 KB/s with 300 ms latency the room's 1.5 MB environment map cannot
// land in 4 s, so the reveal comes between 4 s and 4 s plus slack after the
// stage's code has arrived. Earlier means the reveal skipped the room's wait;
// later means something held the late notice.
//
// Why a room scene's code does not start beside the stage's, as a page's does:
// on m2 (2026-12-13, Chrome 159, headless, 9 interleaved pairs) that requested
// it 5-6 s earlier but delayed the last of the stage's 0.52 MB of code by
// 0.37-0.57 s and the reveal by 0.35-0.59 s. The reveal waits for the stage, and the landing for the
// environment map, never for the scene's code.
//
// A page's ready mark also waits for its fonts (siteOpening.ts). The
// explode-late-fonts case delays every font past the late notice: its reveal
// must wait for them, and no case may reveal while a face is still loading.
//
// Each case opens the framed scene in a fresh headless Chrome and records when
// the document marks itself ready. It fails on a reveal outside that window,
// on a case whose environment map landed before the reveal (it then tests
// nothing), when the throttle did not slow the scene's code, when the page
// fetched another room scene's code, and on a page error.
// STRICT_CAPABILITY=1 also fails a page whose lab reports any capture engine
// but HTML-in-canvas.
//
// ROOM_BASELINE=<another checkout's apps/lab> adds that lab as a second arm,
// in ROOM_BLOCKS (default 1) alternating blocks, recorded without the checks,
// for a before-and-after comparison in one run. ROOM_CASES picks the cases.
//
// Limits: vite preview serves HTTP/1.1 without compression, which overstates
// what code costs against the environment map; one machine; the room's
// landing itself is not observed.
import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {build, preview} from 'vite'
import {WEBGPU_CHROME_ARGS} from '../webgpuChrome.mjs'
import {launchChrome, requireChrome} from '../findChrome.mjs'
import {HTML_IN_CANVAS_ENGINE, reportedEngine} from '../captureEngineNames.ts'
import {sceneFiles, throttleNetwork} from './requestControls.mjs'

const STAGE = 'src/ThreeRoomStage.tsx'
const THROTTLE = {kbps: 100, latencyMs: 300}
// A throttled room takes about 25 s to open (m2, 2026-12-13); this bounds a stall, not a slow run.
const OPEN_TIMEOUT_MS = 120_000
// SceneLoading's REVEAL_LATE_MS, and the frames and module evaluation between the stage's last file and the notice: 40-100 ms on m2.
const LATE_MS = 4000, LATE_SLACK_MS = 250
const ENVIRONMENT = '/hdri/potsdamer_platz_1k.hdr'
// Past the late notice, which comes about 14 s into a throttled visit (m2, 2026-12-13).
const LATE_FONTS_DELAY_MS = 16_000
const scenes = {workspace: 'src/scenes/workspace/Workspace.tsx', glass: 'src/scenes/glass/Glass.tsx', explode: 'src/scenes/explode/Explode.tsx'}
const cases = [...Object.keys(scenes).map(scene => ({name: scene, scene})), {name: 'explode-late-fonts', scene: 'explode', fontDelayMs: LATE_FONTS_DELAY_MS}]
const selected = process.env.ROOM_CASES ? process.env.ROOM_CASES.split(',').map(name => cases.find(item => item.name === name.trim())) : cases
assert.ok(selected.length > 0 && selected.every(Boolean), 'ROOM_CASES must name existing cases')
const blocks = Number(process.env.ROOM_BLOCKS ?? 1)
assert.ok(Number.isInteger(blocks) && blocks >= 1 && blocks <= 5, 'ROOM_BLOCKS must be 1 to 5')
const output = process.env.ROOM_OUTPUT ?? path.join(tmpdir(), 'munari-room-opening')
const arms = [{name: 'current', root: path.resolve(import.meta.dirname, '../../apps/lab'), checked: true}]
if (process.env.ROOM_BASELINE) arms.push({name: 'baseline', root: path.resolve(process.env.ROOM_BASELINE), checked: false})

async function serve(arm) {
  const outDir = path.join(output, arm.name, 'dist')
  await build({root: arm.root, logLevel: 'warn', build: {outDir, emptyOutDir: true, manifest: true}})
  const server = await preview({root: arm.root, logLevel: 'warn', build: {outDir}, preview: {host: '127.0.0.1', port: 0}})
  const manifest = JSON.parse(await readFile(path.join(outDir, '.vite/manifest.json'), 'utf8'))
  assert.ok([STAGE, ...Object.values(scenes)].every(key => manifest[key]?.isDynamicEntry), `${arm.name}: the stage and each room scene must be chunks of their own`)
  return {...arm, server, manifest, url: `http://127.0.0.1:${server.httpServer.address().port}`}
}

async function measure(arm, {name, scene, fontDelayMs = 0}) {
  const {manifest} = arm
  const entry = '/' + manifest[scenes[scene]].file
  const others = Object.entries(scenes).filter(([name]) => name !== scene).map(([, key]) => '/' + manifest[key].file)
  const browser = await launchChrome({executablePath: requireChrome(), headless: true, defaultViewport: {width: 1440, height: 900}, timeout: 30_000, protocolTimeout: OPEN_TIMEOUT_MS,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']})
  try {
    const page = await browser.newPage(), errors = [], requests = []
    page.setDefaultTimeout(OPEN_TIMEOUT_MS)
    page.on('pageerror', error => errors.push(String(error)))
    let fontsDelayed = 0
    await page.setRequestInterception(true)
    page.on('request', async request => {
      const file = new URL(request.url()).pathname
      requests.push(file)
      if (fontDelayMs && file.endsWith('.woff2')) { fontsDelayed++; await delay(fontDelayMs) }
      await request.continue()
    })
    await page.setCacheEnabled(false)
    await page.evaluateOnNewDocument(() => {
      window.__readyAt = null
      new MutationObserver(() => {
        if (window.__readyAt !== null || document.documentElement?.dataset.pageReady !== 'true') return
        window.__readyAt = performance.now()
        window.__fontsAtReady = document.fonts.status
        window.__facesAtReady = [...document.fonts].filter(face => face.status === 'loaded').length
      })
        .observe(document, {attributes: true, subtree: true, attributeFilter: ['data-page-ready']})
    })
    await throttleNetwork(await page.createCDPSession(), THROTTLE)
    await page.goto(`${arm.url}/?scene=${scene}&framed`, {waitUntil: 'load'})
    await page.waitForFunction(() => window.__readyAt !== null)
    if (process.env.STRICT_CAPABILITY === '1') assert.equal(await reportedEngine(page), HTML_IN_CANVAS_ENGINE, 'STRICT_CAPABILITY=1 requires the HTML-in-canvas engine')
    const timing = await page.evaluate(([entry, sceneOwn, stageOwn, environment]) => {
      const resource = file => performance.getEntriesByType('resource').find(item => new URL(item.name).pathname === file)
      const arrived = files => Math.max(...files.map(file => resource(file)?.responseEnd ?? NaN))
      return {readyMs: window.__readyAt, sceneRequestedMs: resource(entry)?.startTime ?? NaN, sceneArrivedMs: arrived(sceneOwn), stageArrivedMs: arrived(stageOwn),
        stageBytes: stageOwn.reduce((sum, file) => sum + (resource(file)?.encodedBodySize ?? NaN), 0), environmentArrivedMs: resource(environment)?.responseEnd ?? null,
        fontsAtReady: window.__fontsAtReady, facesAtReady: window.__facesAtReady,
        fontsArrivedMs: Math.max(...performance.getEntriesByType('resource').filter(item => item.name.endsWith('.woff2') && item.startTime < window.__readyAt).map(item => item.responseEnd))}
    }, [entry, sceneFiles(manifest, scenes[scene], STAGE), sceneFiles(manifest, STAGE, 'index.html'), ENVIRONMENT])
    return {arm: arm.name, name, scene, fontDelayMs, fontsDelayed, ...timing, otherScenes: requests.filter(file => others.includes(file)), errors}
  } finally {
    await browser.close()
  }
}

function check(result) {
  const {name: scene, readyMs, sceneRequestedMs, sceneArrivedMs, stageArrivedMs, environmentArrivedMs, fontDelayMs, fontsDelayed, fontsAtReady, facesAtReady, fontsArrivedMs, otherScenes, errors} = result
  assert.ok(Number.isFinite(stageArrivedMs), `${scene}: the stage's code must be observed`)
  assert.equal(fontsAtReady, 'loaded', `${scene}: the reveal must not come while a face is still loading`)
  const afterStage = readyMs - stageArrivedMs
  if (fontDelayMs) {
    assert.ok(fontsDelayed > 0 && facesAtReady > 0, `${scene}: the font-delay control must delay a face the page uses`)
    assert.ok(fontsArrivedMs > stageArrivedMs + LATE_MS, `${scene}: the delayed fonts must arrive after the late notice, or the case tests nothing`)
    assert.ok(readyMs >= fontsArrivedMs, `${scene}: the reveal must wait for the delayed fonts (revealed ${Math.round(readyMs)} ms, fonts ${Math.round(fontsArrivedMs)} ms)`)
  } else {
    assert.ok(afterStage >= LATE_MS && afterStage <= LATE_MS + LATE_SLACK_MS, `${scene}: the reveal must come at the late notice, ${LATE_MS}-${LATE_MS + LATE_SLACK_MS} ms after the stage's code arrived (came ${Math.round(afterStage)} ms after)`)
    assert.ok(environmentArrivedMs === null || environmentArrivedMs > readyMs, `${scene}: the environment map must still be loading at the reveal, or the case does not reach the late notice`)
  }
  assert.ok(Number.isFinite(sceneRequestedMs) && Number.isFinite(sceneArrivedMs), `${scene}: the scene's code must be observed before the reveal`)
  assert.ok(sceneArrivedMs - sceneRequestedMs >= THROTTLE.latencyMs, `${scene}: the throttle must slow the scene's code by at least its latency`)
  assert.deepEqual(otherScenes, [], `${scene} must not fetch another room scene's code`)
  assert.deepEqual(errors, [])
}

await mkdir(output, {recursive: true})
const served = []
try {
  for (const arm of arms) served.push(await serve(arm))
  const results = []
  for (let block = 0; block < blocks; block++) {
    const order = block % 2 ? [...served].reverse() : served
    for (const scenario of selected) for (const arm of order) {
      const result = await measure(arm, scenario)
      console.log(JSON.stringify({block, ...result, errors: result.errors.length}))
      results.push(result)
      if (arm.checked) check(result)
    }
  }
  await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
} finally {
  for (const {server} of served) await new Promise(resolve => server.httpServer.close(resolve))
}
