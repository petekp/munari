// Film page — the Genie scene loaded for film-window.mjs, and the handoffs it
// drives on it.
//
// The law: the film window is brought to the front before anything is
// recorded, so no other desk window covers the film rectangle the scorer
// reads, and every handoff waits for its landing and for the film to unfreeze
// before the next one starts. A landing that does not come in 10 s fails with
// the page's state and probe log.
//
// This module owns the page and the drives; film-window.mjs owns the
// recordings and the verdicts.

import { setChromeViewport } from '../chromeViewport.mjs'
import { installFilmSampler } from './filmSampler.mjs'

export const WIN = 'triangolo'
const VIEWPORT = { width: 1100, height: 800, deviceScaleFactor: 1 }
const SETTLE_MS = Number(process.env.SETTLE_MS || 140)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Loads Genie on an opened recorder page, brings the film window to the front and installs the sampler. */
export async function openFilmPage(opened, port, holeAtWall) {
  const { page } = opened
  const session = { opened, page, pageErrors: [], lossCaused: false, cdp: null }
  page.on('pageerror', (error) => session.pageErrors.push(String(error?.stack || error)))
  page.on('console', (message) => {
    // A bare Vite root has no favicon. Resource 404s are browser noise; a
    // broken module still reports a page error or a Vite overlay error.
    // Three reports the loss this probe causes as a console error.
    if (
      message.type() === 'error' &&
      !/Failed to load resource/.test(message.text()) &&
      !(session.lossCaused && /Device Lost:/.test(message.text()))
    ) {
      session.pageErrors.push(`console: ${message.text()}`)
    }
  })
  try {
    await setChromeViewport(page, VIEWPORT)
    // WebGPU can lose a device only by crashing the GPU process, which also
    // stops the film's video decoder, or by destroy(), which Three ignores as
    // its own dispose. So each device's `lost` promise is replaced with one
    // this probe resolves, which runs Three's own loss handler.
    await page.evaluateOnNewDocument(() => {
      window.__losableDevices = []
      if (!('GPUAdapter' in globalThis)) return
      const requestDevice = GPUAdapter.prototype.requestDevice
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await requestDevice.apply(this, args)
        let lose
        const lost = new Promise((resolve) => {
          lose = resolve
        })
        Object.defineProperty(device, 'lost', { value: lost })
        window.__losableDevices.push({ device, lose })
        return device
      }
    })
    await page.goto(`http://localhost:${port}/?scene=genie&framed`, { waitUntil: 'load' })
    await page.waitForFunction(
      () => {
        const decoder = document.querySelector('[data-genie-film-role="decoder"]')
        const canvas = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].find(node => !node.closest('[data-munari-snapshot]'))
        return (
          document.fonts.status === 'loaded' &&
          decoder instanceof HTMLVideoElement &&
          decoder.dataset.genieFilmAttached === 'true' &&
          decoder.readyState >= 2 &&
          !decoder.paused &&
          decoder.currentTime > 0 &&
          canvas instanceof HTMLCanvasElement &&
          canvas.dataset.genieFilmAttached === 'true' &&
          canvas.dataset.genieFilmReady === 'true' &&
          Number(canvas.dataset.genieFilmGeneration) > 0 &&
          Number(canvas.dataset.genieFilmDrawCount) > 0
        )
      },
      { timeout: 20_000 },
    )

    // Bring the film to the front. The fixed film rectangle must not be hidden
    // by another desk window when the recorded images are sampled.
    const exposedTitlebar = await page.evaluate((win) => {
      const bar = document.querySelector(`.gen-slot[data-win="${win}"] .gen-titlebar`)
      const slot = bar?.closest('.gen-slot')
      if (!bar || !slot) return null
      const rect = bar.getBoundingClientRect()
      const y = Math.round(rect.top + rect.height / 2)
      for (let x = Math.round(rect.right) - 4; x > rect.left; x -= 4) {
        const hit = document.elementFromPoint(x, y)
        if (hit && slot.contains(hit) && !hit.closest('.gen-lamp')) return { x, y }
      }
      return null
    }, WIN)
    if (!exposedTitlebar) throw new Error('film-window: no exposed film titlebar point')
    await page.mouse.click(exposedTitlebar.x, exposedTitlebar.y)
    await page.waitForFunction(
      (win) => document.querySelector(`.gen-slot[data-win="${win}"] .gen-sheet`)?.dataset.front === 'true',
      { timeout: 3000 },
      WIN,
    )
    await sleep(250)

    await installFilmSampler(page, WIN, holeAtWall)
    session.cdp = await page.createCDPSession()
    return session
  } catch (error) {
    await opened.close()
    throw error
  }
}

export const setPhase = (page, phase) =>
  page.evaluate((next) => {
    window.__filmWindowGate.phase = next
  }, phase)

export const pressKey = async (page, selector, where) => {
  const focused = await page.evaluate((value) => {
    const element = document.querySelector(value)
    if (!element) return false
    element.focus()
    return document.activeElement === element
  }, selector)
  if (!focused) throw new Error(`${where}: ${selector} did not take focus`)
  await page.keyboard.press('Enter')
}

const waitLanding = async (page, filled, away, where) => {
  try {
    await page.waitForFunction(
      (win, expectedFilled, expectedAway) => {
        const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
        const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
        const canvas = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].find(node => !node.closest('[data-munari-snapshot]'))
        return (
          tile?.dataset.filled === expectedFilled &&
          (slot?.dataset.away === 'true') === expectedAway &&
          canvas?.dataset.genieFilmFrozen === 'false'
        )
      },
      { timeout: 10_000 },
      WIN,
      String(filled),
      away,
    )
  } catch {
    const state = await page.evaluate((win) => {
      const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
      const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
      const canvas = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].find(node => !node.closest('[data-munari-snapshot]'))
      return {
        filled: tile?.dataset.filled,
        away: slot?.dataset.away,
        pour: tile?.style.getPropertyValue('--pour'),
        frozen: canvas?.dataset.genieFilmFrozen,
        generation: canvas?.dataset.genieFilmGeneration,
        error: canvas?.dataset.genieFilmError,
        probes: window.__filmWindowGate?.probes,
      }
    }, WIN)
    throw new Error(`${where}: landing timed out: ${JSON.stringify(state)}`)
  }
}

export const minimizeLamp = `.gen-slot[data-win="${WIN}"] .gen-lamp[data-role="minimize"]`
const dockTile = `.gen-tile[data-win="${WIN}"]`

/** Minimizes or restores the film window in `phase` and settles; returns the drive's wall time. */
export async function handoff(page, phase, minimize, where) {
  await setPhase(page, phase)
  const start = Date.now()
  await pressKey(page, minimize ? minimizeLamp : dockTile, where)
  await waitLanding(page, minimize, minimize, where)
  const end = Date.now()
  await sleep(SETTLE_MS)
  await setPhase(page, 'idle')
  return { start, end }
}
