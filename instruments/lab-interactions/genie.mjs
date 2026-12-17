// The Genie part of gate:lab-interactions: touch input on the dock, read
// through the scene's own markers (.gen-slot[data-away], .gen-tile[data-filled]).
// `ctx.page` is the page `go` last opened.
//
// A drag up from a filled dock tile restores its window. With the browser's
// default touch-action, Chrome claimed that drag as a pan and cancelled the
// pointer after about 30 px, so on a touch screen the restore never started
// while the same drag with a mouse worked (m2, 2026-12-15). A release that
// never claimed the drag restores as a tap, so the walk requires the window
// to have left the dock before the finger lifts. The scene reads the finger
// in its frames, so each move waits for one.
//
// The walk runs at a phone's 390x844. There the windows cascade so every
// minimize lamp is exposed (geniePhone.css), and the walk requires each lamp's
// centre to hit that lamp. Until the first minimize, a ring outside the
// capture root pulses on the front window's lamp; the walk requires exactly
// one, centred on the front window's lamp within half a pixel, a still ring
// once the page is idle, and none once a window has docked, including after a
// restore. Each lamp also takes presses at the edges and corners of a 24 px
// square around its centre, the target WCAG 2.5.8 asks for, through its
// invisible 25 px hit area, and leaves its neighbours' presses alone. The
// walk docks the front window by double-clicking its titlebar, requires Tab
// to reach its dock tile and skip the three empty ones, restores it
// by touch, so the dock is empty again, and taps all four lamps. A handler that works for one window
// only fails, and the last is the working window, whose phone size the
// cascade sets.
//
// A press on a lamp that Escape cancels must not minimize, even with another
// key pressed before the finger lifts, and a press on a titlebar that Escape
// cancels right after a click must not dock it by double-click. The phone
// layout checks run first (genie-layout.mjs).

import { centre, docked, DRAG_PX, DRAG_STEPS, lampSelector, nextFrame, onDesk } from './genie-page.mjs'
import { checkPhoneLayouts } from './genie-layout.mjs'

// How far the window is toward its dock tile, 1 docked (Genie.tsx writeSlot).
const dockProgress = (win) => Number(document.querySelector(`.gen-tile[data-win="${win}"]`)?.style.getPropertyValue('--gen-progress') || 1)
const LEFT_DOCK = 0.9
// The front window is the desk slot stacked highest.
const pulseOffset = () => {
  const pulses = document.querySelectorAll('.gen-lamp-pulse')
  const slots = [...document.querySelectorAll('.gen-slot:not([data-away])')]
  const front = slots.reduce((top, slot) => (Number(getComputedStyle(slot).zIndex) > Number(getComputedStyle(top).zIndex) ? slot : top), slots[0])
  const pulse = pulses[0]
  const lamp = front?.querySelector('.gen-lamp[data-role="minimize"]')
  if (pulses.length !== 1 || !lamp || pulse.closest('.gen-slot') !== front || !pulse.checkVisibility({ visibilityProperty: true })) return null
  const a = pulse.getBoundingClientRect()
  const b = lamp.getBoundingClientRect()
  return Math.max(Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)), Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)))
}
const PULSE_TOLERANCE_PX = 0.5
// A tenth of the pulse's 1.4 s cycle (genieLamp.css).
const PULSE_SAMPLE_MS = 140
// At rest the pulse holds a still ring larger than its lamp (genieLamp.css).
const stillRing = () => {
  const pulse = document.querySelector('.gen-lamp-pulse[data-resting]')
  if (!pulse) return null
  const lamp = pulse.parentElement.querySelector('.gen-lamp[data-role="minimize"]')
  const style = getComputedStyle(pulse)
  const ringColour = document.createElement('canvas').getContext('2d')
  ringColour.fillStyle = style.borderTopColor
  ringColour.fillRect(0, 0, 1, 1)
  return {
    still: style.animationName === 'none',
    painted: parseFloat(style.borderTopWidth) >= 1 && ringColour.getImageData(0, 0, 1, 1).data[3] > 0,
    visible: pulse.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    outside: pulse.getBoundingClientRect().width > lamp.getBoundingClientRect().width,
    centred: (() => {
      const a = pulse.getBoundingClientRect()
      const b = lamp.getBoundingClientRect()
      return Math.max(Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)), Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))) <= 0.5
    })(),
  }
}
// The rest clock rests 5 s after the last input and fades out over its own
// fade, so the ring has stilled well within this.
const REST_WAIT_MS = 10_000

export async function walkGenie(ctx) {
  const { problems } = ctx
  if (!(await checkPhoneLayouts(ctx))) return
  const { page } = ctx
  await checkPulse(page, problems)
  // The pulse must stay gone once a window has docked, even when the visitor
  // restores the only docked window and the dock is empty again. The front
  // window takes that turn, so its restore puts back the first stacking and
  // the other lamps stay exposed for their taps.
  if (!(await checkEscapeCancels(page, problems))) return
  const win = 'scheda'
  // Docked by a plain double-click: the Escape case above passes only if
  // this one docks.
  const bar = await centre(page, `.gen-slot[data-win="${win}"] .gen-title`)
  await page.mouse.click(bar.x, bar.y, { count: 2 })
  if (!(await page.waitForFunction(docked, { timeout: 10_000, polling: 'raf' }, win).then(() => true, () => false))) {
    problems.push(`genie: a double-click on ${win}'s titlebar did not dock it`)
    return
  }
  if (await page.$('.gen-lamp-pulse')) problems.push(`genie: the minimize pulse is still showing after ${win} docked`)
  await checkTabbedTiles(page, problems, win)
  const tile = await centre(page, `.gen-tile[data-win="${win}"]`)
  await page.touchscreen.touchStart(tile.x, tile.y)
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.touchscreen.touchMove(tile.x, tile.y - (step * DRAG_PX) / DRAG_STEPS)
    await nextFrame(page)
  }
  await nextFrame(page)
  const progress = await page.evaluate(dockProgress, win)
  await page.touchscreen.touchEnd()
  if (!(progress < LEFT_DOCK)) {
    problems.push(`genie: a touch drag up from ${win}'s dock tile left it at progress ${progress} before release, so the drag never took the window`)
    return
  }
  if (!(await page.waitForFunction(onDesk, { timeout: 10_000, polling: 'raf' }, win).then(() => true, () => false))) {
    problems.push(`genie: a touch drag up from ${win}'s dock tile did not restore it`)
    return
  }
  if (await page.$('.gen-lamp-pulse')) problems.push(`genie: the minimize pulse came back after ${win} was restored`)
  for (const tapped of ['quadrato', 'cerchio', 'triangolo', 'scheda']) {
    if (!(await tapToDock(page, problems, tapped))) return
  }
}

// Before the first minimize: one pulse on the front lamp, moving while the
// page is used and a still ring once it rests.
async function checkPulse(page, problems) {
  // A key press is input to the rest clock, so the pulse is awake and moving
  // when it is measured, and its coming to rest below is not a head start.
  await page.keyboard.press('Shift')
  await nextFrame(page)
  if (!(await page.evaluate((sampleMs) => {
    const pulse = document.querySelector('.gen-lamp-pulse')
    if (!pulse || pulse.hasAttribute('data-resting') || !pulse.getAnimations().some((animation) => animation.playState === 'running')) return false
    // A running animation whose frames are all alike would look still.
    const before = getComputedStyle(pulse).transform
    return new Promise((resolve) => setTimeout(() => resolve(getComputedStyle(pulse).transform !== before), sampleMs))
  }, PULSE_SAMPLE_MS))) problems.push('genie: with the page just used, the minimize pulse is not animating')
  // The pulse is a scale and fade around the lamp's centre, so a mid-animation
  // box still shares that centre.
  const offset = await page.evaluate(pulseOffset)
  if (offset === null) problems.push('genie: before the first minimize there is not exactly one pulse, on the front window\'s minimize lamp')
  else if (offset > PULSE_TOLERANCE_PX) problems.push(`genie: the minimize pulse sits ${offset} px off its lamp's centre`)
  const rested = await page.waitForFunction(() => document.querySelector('.gen-lamp-pulse[data-resting]'), { timeout: REST_WAIT_MS }).then(() => true, () => false)
  const ring = rested ? await page.evaluate(stillRing) : null
  if (!ring) problems.push('genie: the minimize pulse never came to rest with the page idle')
  else if (!(ring.still && ring.painted && ring.visible && ring.outside && ring.centred)) problems.push(`genie: at rest the minimize pulse is not a still ring around its lamp (${JSON.stringify(ring)})`)
}

// Tab reaches the tile of a docked window and skips the empty ones, which
// restore nothing.
const TAB_LIMIT = 60
async function checkTabbedTiles(page, problems, dockedWin) {
  const reached = new Set()
  for (let press = 0; press < TAB_LIMIT; press++) {
    await page.keyboard.press('Tab')
    const step = await page.evaluate(() => {
      const element = document.activeElement ?? document.body
      const wrapped = element === window.__genieTabFirst
      window.__genieTabFirst ??= element
      return { wrapped, tile: element.matches('.gen-tile') ? element.dataset.win : null }
    })
    if (step.wrapped) break
    if (step.tile) reached.add(step.tile)
  }
  await page.evaluate(() => {
    delete window.__genieTabFirst
    document.activeElement?.blur()
  })
  if (!reached.has(dockedWin)) problems.push(`genie: Tab never reached the dock tile of ${dockedWin}, which is docked`)
  const empty = [...reached].filter((win) => win !== dockedWin)
  if (empty.length > 0) problems.push(`genie: Tab reached the empty dock tiles of ${empty.join(', ')}, which restore nothing`)
}

async function tapToDock(page, problems, tapped) {
  const lamp = await centre(page, lampSelector(tapped))
  await page.touchscreen.tap(lamp.x, lamp.y)
  if (!(await page.waitForFunction(docked, { timeout: 10_000, polling: 'raf' }, tapped).then(() => true, () => false))) {
    problems.push(`genie: a tap on ${tapped}'s minimize lamp did not dock it`)
    return false
  }
  if (await page.$('.gen-lamp-pulse')) problems.push(`genie: the minimize pulse is still showing after ${tapped} docked`)
  return true
}

// The swallow that keeps a cancelled press from clicking holds until that
// pointer's next press, so each case waits long enough for a late click.
const CLICK_WAIT_MS = 500

// What the page dispatched since the last call: a case whose input never
// produced the click it cancels would pass on a scene with no swallow.
const dispatchedSince = (page) => page.evaluate(() => {
  const seen = window.__genieDispatched ?? { touchClicks: 0, doubleClicks: 0 }
  if (!window.__genieDispatched) {
    window.addEventListener('click', (e) => { if (e.pointerType === 'touch') window.__genieDispatched.touchClicks++ }, true)
    window.addEventListener('dblclick', () => { window.__genieDispatched.doubleClicks++ }, true)
  }
  window.__genieDispatched = { touchClicks: 0, doubleClicks: 0 }
  return seen
})

// A takeoff on a slow runner can outlast the wait before the window leaves
// the desk, but the pulse unmounts in the same commit as any minimize, and
// these presses come before the first one.
const stillOnDesk = async (page) => (await page.evaluate(onDesk, 'scheda')) && !!(await page.$('.gen-lamp-pulse'))

async function checkEscapeCancels(page, problems) {
  await dispatchedSince(page)
  const lamp = await centre(page, lampSelector('scheda'))
  await page.touchscreen.touchStart(lamp.x, lamp.y)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift')
  await page.touchscreen.touchEnd()
  await new Promise((resolve) => setTimeout(resolve, CLICK_WAIT_MS))
  if (!(await stillOnDesk(page))) {
    problems.push('genie: a touch on the minimize lamp that Escape cancelled, with Shift pressed before the finger lifted, still minimized the window')
    return false
  }
  if ((await dispatchedSince(page)).touchClicks === 0) {
    problems.push('genie: the touch that Escape cancelled produced no click, so the check of its swallow measured nothing')
    return false
  }
  const bar = await centre(page, '.gen-slot[data-win="scheda"] .gen-title')
  await page.mouse.click(bar.x, bar.y)
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down({ clickCount: 2 })
  await page.keyboard.press('Escape')
  await page.mouse.up({ clickCount: 2 })
  await new Promise((resolve) => setTimeout(resolve, CLICK_WAIT_MS))
  if (!(await stillOnDesk(page))) {
    problems.push('genie: a second press on the titlebar that Escape cancelled still docked the window by double-click')
    return false
  }
  if ((await dispatchedSince(page)).doubleClicks === 0) {
    problems.push('genie: the titlebar presses produced no double-click, so the check of its swallow measured nothing')
    return false
  }
  return true
}
