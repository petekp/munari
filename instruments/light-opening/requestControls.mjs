// Startup request controls — the faults probe:light-opening injects into the
// real requests of a lab page: a delayed or stalled shadow worker, delayed or
// failed fonts, a delayed entry script, a delayed scene entry and a throttled
// network. Each control counts what it intercepted, so run.mjs can fail a case
// whose control never touched the page.
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

/** The scene's own files: its entry and each chunk it imports that `base` does not. */
export function sceneFiles(manifest, entry, base) {
  const closure = (key, seen = new Set()) => {
    if (seen.has(key)) return seen
    seen.add(key)
    for (const next of manifest[key].imports ?? []) closure(next, seen)
    return seen
  }
  const shared = closure(base)
  return [...closure(entry)].filter(key => !shared.has(key)).map(key => '/' + manifest[key].file)
}

const REVEAL = 'src/components/ThreePageLoading.tsx'
/** The scene's own files, then the files of the reveal it renders inside. */
export const codeFiles = (manifest, entry) => [sceneFiles(manifest, entry, REVEAL), sceneFiles(manifest, REVEAL, 'index.html')]

// App asks for the scene's code beside its reveal's (apps/lab/src/lib/lazyPage.ts), and Postcard's deadline starts once that code has arrived.
function assertSceneWait(controls, revealMs, sceneDelay, deadlineMs) {
  assert.ok(controls.sceneRequestedMs < controls.revealArrivedMs, `The scene's code must be requested before the reveal's code has arrived (asked ${Math.round(controls.sceneRequestedMs)} ms, reveal ${Math.round(controls.revealArrivedMs)} ms)`)
  if (!sceneDelay) return
  assert.ok(controls.sceneDelayed > 0, 'The scene-delay control must intercept the scene entry')
  if (sceneDelay > deadlineMs) assert.ok(controls.sceneArrivedMs - controls.revealArrivedMs > deadlineMs, `The scene's code must arrive more than ${deadlineMs} ms after the reveal's (reveal ${Math.round(controls.revealArrivedMs)} ms, scene ${Math.round(controls.sceneArrivedMs)} ms)`)
  assert.ok(revealMs - controls.sceneArrivedMs >= deadlineMs, `The reveal must wait for the deadline of the page inside it (revealed ${Math.round(revealMs)} ms, scene code ${Math.round(controls.sceneArrivedMs)} ms)`)
}

// A first visit on a slow connection. Chrome applies it to every request, including intercepted ones.
export async function throttleNetwork(client, throttle) {
  if (!throttle) return
  await client.send('Network.enable')
  await client.send('Network.emulateNetworkConditions', {offline: false, latency: throttle.latencyMs, downloadThroughput: throttle.kbps * 1024, uploadThroughput: throttle.kbps * 1024})
}

/** Fails a case whose controls never touched the page, or whose reveal broke the deadline a control sets up. */
export function assertControls(controls, states, readyMark, {scene, early, stalledWorker, fontDelay, brokenFonts, hiddenMs, sceneDelay, throttle}, {deadlineMs, slackMs}) {
  if(throttle)assert.ok(controls.sceneArrivedMs-controls.sceneRequestedMs>=throttle.latencyMs,'The throttle control must slow the scene\'s code by at least its latency')
  assert.ok(controls.entryDelayed>0,'The delayed entry control must intercept the actual entry script')
  if(early)assert.ok(controls.forcedReady,'The early-ready control must mark the document ready before the page does')
  if(early&&scene==='postcard')assert.ok(controls.workerDelayed>0,'The postcard control must delay the actual shadow worker')
  if(stalledWorker){
    assert.ok(controls.workerStalled>0,'The stalled-worker control must intercept the actual worker')
    // The deadline starts once the mounted page has its fonts.
    const start = Math.max(states.find(state => state.fonts === 'loaded')?.time ?? Infinity, states.find(state => state.content)?.time ?? Infinity)
    assert.ok(readyMark.time - start <= deadlineMs + slackMs, 'A stalled worker must fall back to native content within the deadline')
  }
  if(fontDelay)assert.ok(controls.fontsDelayed>0,'The font-delay control must intercept a requested font')
  assertSceneWait(controls, readyMark.time, sceneDelay, deadlineMs)
  if(brokenFonts)assert.ok(controls.fontsFailed>0,'The font-failure control must abort a requested font')
  if(hiddenMs)assert.ok(controls.hiddenThroughDeadline,'The background-tab control must keep the page hidden past the deadline')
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
