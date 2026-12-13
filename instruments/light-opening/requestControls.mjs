// Startup request controls — the faults probe:light-opening injects into the
// real requests of a lab page: a delayed or stalled shadow worker, delayed or
// failed fonts, a delayed entry script and a delayed scene entry. Each control
// counts what it intercepted, so run.mjs can fail a case whose control never
// touched the page.
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

/** The scene's own files: its entry and each chunk it imports that the stage does not. */
export function sceneFiles(manifest, entry, stage) {
  const closure = (key, seen = new Set()) => {
    if (seen.has(key)) return seen
    seen.add(key)
    for (const next of manifest[key].imports ?? []) closure(next, seen)
    return seen
  }
  const staged = closure(stage)
  return [...closure(entry)].filter(key => !staged.has(key)).map(key => '/' + manifest[key].file)
}

// The reveal boundary asks for the scene's code as it mounts, and Postcard's deadline starts once that code has arrived.
export function assertSceneWait(controls, revealMs, sceneDelay, deadlineMs) {
  if (!sceneDelay) return
  assert.ok(controls.sceneDelayed > 0, 'The scene-delay control must intercept the scene entry')
  if (sceneDelay > deadlineMs) assert.ok(controls.sceneArrivedMs - controls.sceneRequestedMs > deadlineMs, `The scene's code must arrive more than ${deadlineMs} ms after the reveal asks for it (asked ${Math.round(controls.sceneRequestedMs)} ms, arrived ${Math.round(controls.sceneArrivedMs)} ms)`)
  assert.ok(revealMs - controls.sceneArrivedMs >= deadlineMs, `The reveal must wait for the deadline of the page inside it (revealed ${Math.round(revealMs)} ms, scene code ${Math.round(controls.sceneArrivedMs)} ms)`)
}

export async function routeRequest(request, requests, controls, {origin, early, fontDelay, brokenFonts, stalledWorker, sceneDelay, sceneEntry}) {
  const requested = new URL(request.url())
  requests.push(requested.pathname)
  if (requested.pathname.includes('/lightReliefWorker-')) {
    if (stalledWorker) { controls.workerStalled++;await request.respond({status: 200, contentType: 'application/javascript', body: "addEventListener('message',()=>{})"}); return }
    if (early) { controls.workerDelayed++;await delay(1000) }
  }
  if (requested.pathname.endsWith('.woff2') && requested.origin === origin) {
    if (brokenFonts) { controls.fontsFailed++;await request.abort(); return }
    if (fontDelay) { controls.fontsDelayed++;await delay(fontDelay) }
  }
  if (/\/assets\/index-[^/]+\.js$/.test(requested.pathname)) { controls.entryDelayed++;await delay(180) }
  if (sceneDelay && requested.pathname === sceneEntry) { controls.sceneDelayed++;await delay(sceneDelay) }
  await request.continue()
}
