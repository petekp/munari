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
// walk taps the front lamp, restores that window by touch, so the dock is
// empty again, and taps all four. A handler that works for one window
// only fails, and the last is the working window, whose phone size the
// cascade sets.
//
// A short phone, 360x533, gets the same lamp check, and every window's box
// must end above its dock tile, because a sheet whose bottom reaches its
// bay's centre cannot pour into it (genieLaw.ts). At 360x480 every window
// must still end above its tile, the front two lamps must take presses at
// the cascade's 32 px step floor, and the working window must hold all of
// its contents, as it must at 320x533. At 375x368, a desk too short for
// the working window's floor, and on an 844x390 landscape phone, no window
// may reach below its tile and the front lamp must take presses.

const DRAG_STEPS = 20
const DRAG_PX = 300

const docked = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'true' && slot?.dataset.away === 'true'
}
const onDesk = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'false' && slot !== null && !slot.dataset.away
}
// How far the window is toward its dock tile, 1 docked (Genie.tsx writeSlot).
const dockProgress = (win) => Number(document.querySelector(`.gen-tile[data-win="${win}"]`)?.style.getPropertyValue('--gen-progress') || 1)
const LEFT_DOCK = 0.9
const PHONE = { width: 390, height: 844 }
// The shortest phone frame that holds the whole cascade: every clamp in
// geniePhone.css is at its limit here.
const SHORT_PHONE = { width: 360, height: 533 }
// Shorter still, the back window's titlebar leaves the top by design, but
// the working window keeps its height and stays above the dock.
const SHORTER_PHONE = { width: 360, height: 480 }
// The narrowest phone in use, where the working window's text wraps most,
// short enough that the window sits at its height floor.
const NARROW_PHONE = { width: 320, height: 533 }
// A desk too short for the working window at its 300 px floor: the public
// site's frame on a short phone is this short. The window shortens to keep
// its titlebar on the desk, so the front lamp still takes a press.
const SHORTEST_PHONE = { width: 375, height: 368 }
// A landscape phone, in the wide layout, on a desk shorter than the working
// window's 340 px.
const LANDSCAPE_PHONE = { width: 844, height: 390 }
const WINDOWS = ['quadrato', 'cerchio', 'triangolo', 'scheda']
const lampSelector = (win) => `.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`
const coveredLamps = (windows) =>
  windows.filter((win) => {
    const lamp = document.querySelector(`.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`)
    if (!lamp) return true
    const rect = lamp.getBoundingClientRect()
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== lamp
  })
const sunkWindows = (windows) =>
  windows.filter((win) => {
    const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
    const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
    return !slot || !tile || slot.getBoundingClientRect().bottom > tile.getBoundingClientRect().top
  })
// The working window is the one whose body holds the form; a page without
// exactly one has lost what this check measures, and that fails too.
const clippedControls = () => {
  // Each window's capture host keeps an inert page snapshot of it after the window itself; only the window counts.
  const working = [...document.querySelectorAll('.gen-slot .gen-window')].filter((win) => !win.closest('[data-munari-snapshot]') && win.querySelector('.gen-body input'))
  if (working.length !== 1) return [`form (${working.length} windows hold one)`]
  const box = working[0].getBoundingClientRect()
  const parts = [...working[0].querySelectorAll('.gen-body > *')]
  if (parts.length === 0) return ['body (it is empty)']
  return parts.filter((part) => {
    const rect = part.getBoundingClientRect()
    return rect.top < box.top || rect.left < box.left || rect.bottom > box.bottom || rect.right > box.right
  }).map((part) => part.tagName.toLowerCase())
}
const HIT_REACH_PX = 12
const shortHits = (windows, reach) =>
  windows.flatMap((win) => {
    const lamp = document.querySelector(`.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`)
    if (!lamp) return [win]
    const rect = lamp.getBoundingClientRect()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    const offsets = [-reach, 0, reach].flatMap((dx) => [-reach, 0, reach].map((dy) => [dx, dy]))
    const misses = offsets.filter(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) !== lamp)
    // The hit area must not take a press meant for the lamps beside it, even
    // just inside the near edge of each.
    const neighbours = [...lamp.parentElement.querySelectorAll('.gen-lamp')].filter((other) => other !== lamp)
    const swallowed = neighbours.filter((other) => {
      const r = other.getBoundingClientRect()
      const nearX = r.x < rect.x ? r.right - 1 : r.left + 1
      return document.elementFromPoint(nearX, r.y + r.height / 2) !== other
    })
    return misses.length > 0 || swallowed.length > 0 ? [win] : []
  })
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
    visible: pulse.checkVisibility({ opacityProperty: true }),
    outside: pulse.getBoundingClientRect().width > lamp.getBoundingClientRect().width,
  }
}
// The rest clock rests 5 s after the last input and fades out over its own
// fade, so the ring has stilled well within this.
const REST_WAIT_MS = 10_000
const nextFrame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))

async function centre(page, selector) {
  return page.$eval(selector, (element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
}

async function openGenie(ctx, viewport) {
  await ctx.go('genie', { hasTouch: true, viewport: { deviceScaleFactor: 1, ...viewport } })
  const ready = await ctx.page.waitForFunction(
    () => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm),
    { timeout: 30_000 },
  ).then(() => true, () => false)
  if (!ready) ctx.problems.push('genie never finished building its pipelines')
  return ready
}

// Runs a check in the page and records a problem naming whatever it returns.
async function expectNone(ctx, describe, check, ...args) {
  const found = await ctx.page.evaluate(check, ...args)
  if (found.length > 0) ctx.problems.push(`genie: ${describe(found.join(', '))}`)
}

async function checkPhoneLayouts(ctx) {
  if (!(await openGenie(ctx, SHORT_PHONE))) return false
  await expectNone(ctx, (w) => `at 360x533 the minimize lamp of ${w} is covered`, coveredLamps, WINDOWS)
  await expectNone(ctx, (w) => `at 360x533, where the cascade's step is 32 px, the minimize lamp of ${w} misses a press in its 24 px square or takes one meant for a neighbouring lamp`, shortHits, WINDOWS, HIT_REACH_PX)
  await expectNone(ctx, (w) => `at 360x533 the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
  if (!(await openGenie(ctx, SHORTER_PHONE))) return false
  await expectNone(ctx, (parts) => `at 360x480 the working window cuts off its ${parts}`, clippedControls)
  // Here the step is held at its 32 px floor. The two front windows' lamps
  // are still on the desk; the back two have risen off its top by design.
  await expectNone(ctx, (w) => `at 360x480, with the cascade's step at its 32 px floor, the minimize lamp of ${w} misses a press in its 24 px square`, shortHits, ['quadrato', 'scheda'], HIT_REACH_PX)
  await expectNone(ctx, (w) => `at 360x480 the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
  if (!(await openGenie(ctx, NARROW_PHONE))) return false
  await expectNone(ctx, (parts) => `at 320x533 the working window cuts off its ${parts}`, clippedControls)
  for (const [frame, size] of [[SHORTEST_PHONE, '375x368'], [LANDSCAPE_PHONE, '844x390']]) {
    if (!(await openGenie(ctx, frame))) return false
    await expectNone(ctx, (w) => `at ${size} the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
    await expectNone(ctx, (w) => `at ${size} the minimize lamp of ${w}, the front window, misses a press in its 24 px square`, shortHits, ['scheda'], HIT_REACH_PX)
  }
  if (!(await openGenie(ctx, PHONE))) return false
  await expectNone(ctx, (w) => `at 390 px the minimize lamp of ${w} is covered`, coveredLamps, WINDOWS)
  await expectNone(ctx, (w) => `the minimize lamp of ${w} misses a press in the 24 px square around its centre or takes one meant for a neighbouring lamp`, shortHits, WINDOWS, HIT_REACH_PX)
  return true
}

export async function walkGenie(ctx) {
  const { problems } = ctx
  if (!(await checkPhoneLayouts(ctx))) return
  const { page } = ctx
  // A key press is input to the rest clock, so the pulse is awake and moving
  // when it is measured, and its coming to rest below is not a head start.
  await page.keyboard.press('Shift')
  await nextFrame(page)
  if (!(await page.evaluate(() => {
    const pulse = document.querySelector('.gen-lamp-pulse')
    return !!pulse && !pulse.hasAttribute('data-resting') && getComputedStyle(pulse).animationName !== 'none'
  }))) problems.push('genie: with the page just used, the minimize pulse is not animating')
  // The pulse is a scale and fade around the lamp's centre, so a mid-animation
  // box still shares that centre.
  const offset = await page.evaluate(pulseOffset)
  if (offset === null) problems.push('genie: before the first minimize there is not exactly one pulse, on the front window\'s minimize lamp')
  else if (offset > PULSE_TOLERANCE_PX) problems.push(`genie: the minimize pulse sits ${offset} px off its lamp's centre`)
  const rested = await page.waitForFunction(() => document.querySelector('.gen-lamp-pulse[data-resting]'), { timeout: REST_WAIT_MS }).then(() => true, () => false)
  const ring = rested ? await page.evaluate(stillRing) : null
  if (!ring) problems.push('genie: the minimize pulse never came to rest with the page idle')
  else if (!(ring.still && ring.painted && ring.visible && ring.outside)) problems.push(`genie: at rest the minimize pulse is not a still ring around its lamp (${JSON.stringify(ring)})`)
  // The pulse must stay gone once a window has docked, even when the visitor
  // restores the only docked window and the dock is empty again. The front
  // window takes that turn, so its restore puts back the first stacking and
  // the other lamps stay exposed for their taps.
  const win = 'scheda'
  if (!(await tapToDock(page, problems, win))) return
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
