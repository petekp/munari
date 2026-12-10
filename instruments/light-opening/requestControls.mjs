// Startup request controls — the faults probe:light-opening injects into the
// real requests of a lab page: a delayed or stalled shadow worker, delayed or
// failed fonts, a delayed entry script and a delayed scene entry. Each control
// counts what it intercepted, so run.mjs can fail a case whose control never
// touched the page.
import {setTimeout as delay} from 'node:timers/promises'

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
