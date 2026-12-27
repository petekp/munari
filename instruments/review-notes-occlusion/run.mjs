// review-notes occlusion probe — does the teapot's spout keep a click off the
// note wrapped behind it (decisions.md #78)?
//
// The review notes scene wraps two live notes around a teapot on a turntable.
// The probe pins them where it needs them (POSES). With the wheel at −132° the
// spout stands in front of Mara's note; at −116°
// and −124° nothing does. The probe finds a point on Mara's textarea that the
// scene geometry says is covered at −132° and clear at the other two angles,
// clicks it with a real mouse at each angle, and reads whether the textarea
// took focus. Covered must mean not focused, and clear must mean focused.
//
// The fault check gives the covering mesh a no-op `raycast` at −132°. The same
// click must then focus the note, which shows the block came from that mesh and
// that the opt-out works. Then the probe turns the wheel again, which fails if
// a stale pointer replay left R3F hovering the note (25 Nov 2026).
//
// Then it holds the pointer still on Mara's textarea and turns the wheel through
// the scene graph, with no pointer event, until the spout covers the point. A
// press there must not focus the note. Turned back until nothing covers it, a
// press must. A walk that kept a mesh's hits while the pointer stood still
// fails here (FAULT=pointer-only).
//
// It also measures what the test costs: each visible mesh's plain raycast, the
// note's hit region with occlusion, and paired 1.5 s frame-interval blocks with
// the body's raycast on and off. Paired blocks in one page load read the teapot
// body's raycast calls and time and the script time per frame with the pointer
// at rest, moving, and still while the wheel turns, with every mesh's hits
// dropped once per frame and kept (cost.mjs). With the pointer at rest and the
// hits kept, the body must be raycast on fewer than 5 frames in 100
// (FAULT=every-frame fails this). Last, it reads the main thread's script time
// per frame (CDP ScriptDuration) with the pointer resting on a note and while a
// drag turns the wheel, the two cases a deform that moves no vertex does and
// does not save.
// Headless Chrome paces frames at 60 Hz, so the frame blocks cannot show a
// 120 Hz budget.
//
// Runs both capture engines, html-in-canvas and snapDOM, unless ENGINE names
// one. The snapDOM run launches Chrome without the CanvasDrawElement flag, so
// it is also the no-flag path. CHROME_PATH picks the browser. FAULT names a
// deliberate fault from sourcePatches.mjs, and the run must then fail.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fixtureServer, evidenceDirectory } from '../apiBrowser.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { setChromeViewport } from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { frameCost, pairedCost } from './cost.mjs'
import { hook } from './pageHook.mjs'
import { stillPointer } from './stillPointer.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { collectPageErrors } from '../pageErrors.mjs'

const chromePath = findChrome()
if (!chromePath) throw new Error('no Chrome executable found (set CHROME_PATH)')
const engines = process.env.ENGINE ? [process.env.ENGINE] : ['html-in-canvas', 'snapdom']
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
if (process.env.API_LAB_URL) throw new Error('API_LAB_URL serves no source patches; let the probe start its own lab server')
const output = await evidenceDirectory('review-notes-occlusion')
const server = await fixtureServer('apps/lab', 'API_LAB_URL', output, [sourcePatchPlugin('review-notes-occlusion-patches', sourcePatches, () => ({ fault }))])
// With the pointer at rest and every mesh's hits kept, fewer than 5 frames in
// 100 may raycast the teapot body. Before 10 Dec 2026 every frame did.
const REST_BODY_CALLS_PER_FRAME = 0.05
// The every-frame arm must raycast the body on nearly every frame, or the
// blocks never asked along the body's bounds and the rest bound proves nothing.
const EVERY_FRAME_BODY_CALLS_PER_FRAME = 0.9
const sleep = ms => new Promise(r => setTimeout(r, ms))
const ANGLES = [-132, -116, -124]
// Where the probe pins the two notes on the body, so the spout stands in front
// of Mara's at -132° whatever the demo seeds. The demo keeps its own notes off
// the glaze the spout hides, so its seeds no longer give a covered pose.
const POSES = { spout: { theta: 0.85, s: 196 }, belly: { theta: -0.35, s: 112 } }

async function run(engine) {
  const browser = await launchChrome({ executablePath: chromePath, headless: true, defaultViewport: null, protocolTimeout: 60_000,
    args: [...WEBGPU_CHROME_ARGS, ...(engine === 'snapdom' ? [] : ['--enable-features=CanvasDrawElement']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] })
  const out = { browser: await browser.version(), engineInUse: null, angles: [], cost: null, errors: [] }
  try {
    const page = await browser.newPage()
    collectPageErrors(page, out.errors)
    await setChromeViewport(page, { width: 1280, height: 900 })
    await page.evaluateOnNewDocument(hook, fault)
    await page.goto(server.url + '/?scene=review-notes&framed' + (engine === 'snapdom' ? '&capture=snapdom' : ''), { waitUntil: 'load' })
    await page.waitForFunction(() => window.__occ.ready() && window.__occ.onBody() === '2', { timeout: 30_000 })
    await page.evaluate(poses => { const b = window.__reviewNotes; for (const [id, anchor] of Object.entries(poses)) b.notes.get(id).anchor = anchor; b.wake() }, POSES)
    await sleep(3000)
    out.engineInUse = await page.evaluate(() => window.__occ.engine())
    assert.ok(await page.evaluate(() => window.__occ.patched()), 'the lab served surfaceOcclusion.ts without the probe source patch')
    const stage = await page.$eval('.rn-stage', e => { const r = e.getBoundingClientRect(); return { x: r.left + 30, y: r.bottom - 30 } })
    const turnTo = async (target) => {
      const seen = []
      await page.evaluate(() => window.__occ.blur())
      for (let i = 0; i < 8; i++) {
        const now = await page.evaluate(() => window.__occ.wheel())
        seen.push(now)
        const want = ((-target % 360) + 360) % 360
        let delta = want - now
        if (delta > 180) delta -= 360
        if (delta < -180) delta += 360
        if (delta === 0) return now
        const turnPerPx = await page.evaluate(({ x, y }) => window.__reviewNotes.turnPerPxAt(x, y), stage)
        // A turn too long for the page takes another round of this loop.
        const dx = Math.max(10 - stage.x, Math.min(1270 - stage.x, -(delta * Math.PI / 180) / turnPerPx))
        await page.mouse.move(stage.x, stage.y)
        await page.mouse.down()
        await page.mouse.move(stage.x + dx, stage.y, { steps: Math.max(2, Math.ceil(Math.abs(dx) / 10)) })
        await sleep(200)
        await page.mouse.up()
        await page.mouse.move(stage.x, stage.y)
        await sleep(400)
      }
      throw new Error('the wheel did not reach ' + target + ': ' + JSON.stringify(seen) + ' active=' + (await page.evaluate(() => document.activeElement?.tagName)) + ' at stage point=' + (await page.evaluate(p => { const e = document.elementFromPoint(p.x, p.y); return e?.tagName + '.' + e?.className }, stage)))
    }
    // Which note mesh is Mara's: an uncovered click on it focuses her textarea.
    await turnTo(-116)
    let mara = -1
    for (const index of [0, 1]) {
      await page.evaluate(() => window.__occ.blur())
      const c = await page.evaluate(i => window.__occ.centerOf(i), index)
      await page.mouse.click(c.x, c.y)
      await sleep(250)
      if (await page.evaluate(() => window.__occ.maraFocused())) { mara = index; break }
    }
    assert.ok(mara >= 0, "no note mesh took a click that focused Mara's note at -116°")
    await page.evaluate(i => window.__occ.mark(i), mara)
    const area = await page.evaluate(() => window.__occ.textareaUv())
    assert.ok(area, "Mara's textarea has no layout")
    // Choose the textarea point the spout covers at -132° and nothing covers at -116° and -124°.
    const candidates = []
    for (let i = 1; i < 12; i++) for (let j = 1; j < 6; j++) candidates.push([area.u0 + (area.u1 - area.u0) * i / 12, area.v0 + (area.v1 - area.v0) * j / 6])
    const coverage = {}
    for (const angle of ANGLES) {
      await turnTo(angle)
      coverage[angle] = await page.evaluate(list => list.map(([u, v]) => { const p = window.__occ.project(u, v); return window.__occ.coverAt(p.x, p.y) }), candidates)
    }
    const pick = candidates.findIndex((_, k) => coverage[-132][k].onMara && coverage[-132][k].covered && [-116, -124].every(a => coverage[a][k].onMara && !coverage[a][k].covered))
    assert.ok(pick >= 0, 'no textarea point is covered at -132° and uncovered at -116° and -124°')
    const [u, v] = candidates[pick]
    for (const angle of ANGLES) {
      await turnTo(angle)
      await page.evaluate(() => window.__occ.blur())
      const p = await page.evaluate(([u, v]) => window.__occ.project(u, v), [u, v])
      const geometry = await page.evaluate(p => window.__occ.coverAt(p.x, p.y), p)
      await page.mouse.click(p.x, p.y)
      await sleep(250)
      const focused = await page.evaluate(() => window.__occ.maraFocused())
      out.angles.push({ angle, wheelReadout: await page.evaluate(() => window.__occ.wheel()), point: [Math.round(p.x), Math.round(p.y)], covered: geometry.covered, coveredBy: geometry.by, focused })
    }
    {
      await turnTo(-132)
      await page.evaluate(() => window.__occ.blur())
      const p = await page.evaluate(([u, v]) => window.__occ.project(u, v), [u, v])
      const optedOut = await page.evaluate(p => window.__occ.coverOptOut(p.x, p.y, true), p)
      await page.mouse.click(p.x, p.y)
      await sleep(250)
      out.fault = { optedOut, focused: await page.evaluate(() => window.__occ.maraFocused()) }
      await page.evaluate(() => window.__occ.restoreOptOut())
    }
    out.stillPointer = await stillPointer(page, { turnTo, candidates, area })
    const pickPoint = out.angles[0].point
    await turnTo(-132)
    out.bench = await page.evaluate(([x, y]) => window.__occ.bench(x, y, 200), pickPoint)
    // Felt cost: frame intervals while the pointer rests on Mara's uncovered note, paired blocks with
    // the teapot body's raycast on and off.
    await turnTo(-116)
    const rest = out.angles.find(a => a.angle === -116).point
    await page.mouse.move(rest[0], rest[1])
    await sleep(300)
    out.fps = []
    for (let block = 0; block < 8; block++) {
      const optOut = block % 2 === 1
      const mode = await page.evaluate(on => window.__occ.bodyOptOut(on), optOut)
      await sleep(200)
      out.fps.push({ body: mode, ...(await page.evaluate(() => window.__occ.frames(1500))) })
    }
    await page.evaluate(() => window.__occ.bodyOptOut(false))
    out.cost = await pairedCost(page, {
      rest: { x: rest[0], y: rest[1] },
      from: await page.evaluate(() => window.__occ.project(0.2, 0.5)),
      to: await page.evaluate(() => window.__occ.project(0.8, 0.5)),
      wheel: await page.evaluate(() => window.__occ.wheelAngle()),
    })
    out.frameCost = await frameCost(page, rest, stage)
  } finally {
    await browser.close()
  }
  return out
}

const results = []
let failed = false
try {
  for (const engine of engines) {
    try {
      const r = await run(engine)
      const rest = r.cost?.rest.arms
      const checks = {
        errors: r.errors.length === 0,
        engine: r.engineInUse === engine,
        angles: r.angles.length === 3 && r.angles.every(a => a.focused === !a.covered) && r.angles.find(a => a.angle === -132)?.covered === true,
        optOut: r.fault?.optedOut === true && r.fault?.focused === true,
        stillPointer: r.stillPointer?.covered.covered === true && r.stillPointer.covered.focused === false && r.stillPointer.clear.covered === false && r.stillPointer.clear.focused === true,
        restReuse: rest !== undefined && rest.kept.bodyCallsPerFrame < REST_BODY_CALLS_PER_FRAME && rest['every-frame'].bodyCallsPerFrame >= EVERY_FRAME_BODY_CALLS_PER_FRAME,
      }
      r.checks = checks
      const ok = Object.values(checks).every(Boolean)
      if (!ok) failed = true
      results.push({ chrome: chromePath, engine, fault, passed: ok, ...r })
    } catch (e) { failed = true; results.push({ chrome: chromePath, engine, passed: false, error: e.stack }) }
    console.log(JSON.stringify(results.at(-1)))
  }
} finally {
  await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
  await server.close()
}
process.exit(failed ? 1 : 0)
