// Genie's phone layouts for gate:lab-interactions: where each window sits
// on desks of different sizes, and what a resize does to a window.
//
// At 390x844 every minimize lamp is exposed and takes presses in its 24 px
// square. The shortest frame that holds the whole cascade, 360x423, gets the
// same lamp check, and every window's box must end above its dock tile,
// because a sheet whose bottom reaches its bay's centre cannot pour into it
// (genieLaw.ts). At 360x406 every window must still end above its tile, the
// front two lamps must take presses, and the working window must hold all of
// its contents. It must hold them at each height where it gains or loses its
// paragraph too: 360x538 and 320x560 with it, 320x533 without. At 375x368 no
// window may reach below its tile and the front lamp must take presses. On a
// phone held sideways, at 844x390 and at 667x239, the windows stand side by
// side: every titlebar must be on the page, every lamp must take presses,
// and the working window must hold its contents. After that page turns to
// 360x423 no lamp may be covered.
//
// At 375x368 and 844x390, focusing the working window's controls must not
// scroll the window. A window dragged to the desk's bottom at 390x844 and
// released, or let go with Escape, after the page shrinks to 390x550 under
// the held drag must end above its tile, and Escape must put back its
// offset from before the drag. Raised 100 px and held through the shrink,
// it must not pass the desk's bottom when carried back down. One left there
// and lifted by that shrink must go back down when the page grows to
// 390x844 again. Lifted, a drag of it let go with Escape must put back its
// offset and lift, and held it must stay under the hand when the page loses
// 1 px of height. At 360x406 a back window dragged down and back up must
// return to where it started.
//
// The page opens fresh at 360x423 and at 390x844, and resizes to every other
// size, so each layout is the one a resize produces. A fresh open took 1 s
// on the M2 (2026-12-16), and the gate has a 300 s deadline (run.mjs).

import { checkBackWindowReturns, checkDragThroughResize, checkRestingThroughResize } from './genie-drag.mjs'
import { expectNone, openGenie, PHONE, setFrame, SHORTER_PHONE, sunkWindows, WINDOWS } from './genie-page.mjs'

// The shortest phone frame that holds the whole cascade: every clamp in
// geniePhone.css is at its limit here.
const SHORT_PHONE = { width: 360, height: 423 }
// The shortest frames that show the working window's paragraph, at the two
// widths where its text wraps most, and one below the second.
const PARAGRAPH_PHONES = [{ width: 360, height: 538, hasParagraph: true }, { width: 320, height: 560, hasParagraph: true }, { width: 320, height: 533, hasParagraph: false }]
// A desk so short that the back titlebars leave its top.
const SHORTEST_PHONE = { width: 375, height: 368 }
// Phones held sideways, where the windows stand side by side: a common one,
// and the narrowest with the height Safari's bars and the site's bar leave an
// iPhone 16e (measured in the iOS 26.2 Simulator, 2026-12-27).
const LANDSCAPE_PHONES = [{ width: 844, height: 390 }, { width: 667, height: 239 }]
const coveredLamps = (windows) =>
  windows.filter((win) => {
    const lamp = document.querySelector(`.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`)
    if (!lamp) return true
    const rect = lamp.getBoundingClientRect()
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== lamp
  })
// A page without exactly one working window, or one whose body holds no
// form, has lost what this check measures, and that fails too.
// A short page hides the paragraph on purpose (geniePhone.css), so the caller
// says whether it belongs.
const clippedControls = (hasParagraph) => {
  // Each window's capture host keeps an inert page snapshot of it after the window itself; only the window counts.
  const working = [...document.querySelectorAll('.gen-slot[data-win="scheda"] .gen-window')].filter((win) => !win.closest('[data-munari-snapshot]'))
  if (working.length !== 1) return [`window (the page holds ${working.length})`]
  const box = working[0].getBoundingClientRect()
  const parts = [...working[0].querySelectorAll('.gen-body > *')].filter((part) => part.checkVisibility())
  if (!parts.some((part) => part.matches('input') || part.querySelector('input'))) return ['form (the body shows none)']
  if (parts.some((part) => part.tagName === 'P') !== hasParagraph) return [hasParagraph ? 'paragraph (it is hidden)' : 'form (the paragraph takes its place)']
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

const offDesk = (windows) => {
  const desk = document.querySelector('.gen-desk').getBoundingClientRect()
  return windows.filter((win) => {
    const bar = [...document.querySelectorAll(`.gen-slot[data-win="${win}"] .gen-titlebar`)].find((el) => !el.closest('[data-munari-snapshot]'))
    return !bar || !bar.checkVisibility({ visibilityProperty: true }) || bar.getBoundingClientRect().top < desk.top
  })
}

// Focus must not scroll a window inside its own box: the titlebar and its
// lamp would leave the window and the pulse would stay where the lamp was.
// A control that cannot take focus would pass by never scrolling, so it
// counts as a failure too.
const scrolledWindows = () => {
  const controls = [...document.querySelectorAll('.gen-slot[data-win="scheda"] .gen-body :is(input, button, select, textarea, [tabindex])')].filter((control) => !control.closest('[data-munari-snapshot]'))
  if (controls.length === 0) return ['scheda holds no control']
  const unfocused = controls.filter((control) => {
    control.focus()
    return document.activeElement !== control
  })
  if (unfocused.length > 0) return [`${unfocused.length} of scheda's controls took no focus`]
  return [...document.querySelectorAll('.gen-slot .gen-window')].filter((win) => !win.closest('[data-munari-snapshot]') && win.scrollTop !== 0).map((win) => `${win.closest('.gen-slot').dataset.win} scrolled inside its box`)
}

export async function checkPhoneLayouts(ctx) {
  if (!(await openGenie(ctx, SHORT_PHONE))) return false
  await expectNone(ctx, (w) => `at 360x423 the minimize lamp of ${w} is covered`, coveredLamps, WINDOWS)
  await expectNone(ctx, (w) => `at 360x423, where the cascade's step is 32 px, the minimize lamp of ${w} misses a press in its 24 px square or takes one meant for a neighbouring lamp`, shortHits, WINDOWS, HIT_REACH_PX)
  await expectNone(ctx, (w) => `at 360x423 the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
  await setFrame(ctx.page, SHORTER_PHONE)
  await expectNone(ctx, (parts) => `at 360x406 the working window cuts off its ${parts}`, clippedControls, false)
  // Here the step is held at its 32 px floor. The two front windows' lamps
  // are still on the desk; the back two have risen off its top by design.
  await expectNone(ctx, (w) => `at 360x406, with the cascade's step at its 32 px floor, the minimize lamp of ${w} misses a press in its 24 px square`, shortHits, ['quadrato', 'scheda'], HIT_REACH_PX)
  await expectNone(ctx, (w) => `at 360x406 the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
  for (const frame of PARAGRAPH_PHONES) {
    await setFrame(ctx.page, frame)
    await expectNone(ctx, (parts) => `at ${frame.width}x${frame.height} the working window cuts off its ${parts}`, clippedControls, frame.hasParagraph)
  }
  for (const [frame, lamps] of [[SHORTEST_PHONE, ['scheda']], ...LANDSCAPE_PHONES.map((phone) => [phone, WINDOWS])]) {
    const size = `${frame.width}x${frame.height}`
    await setFrame(ctx.page, frame)
    await expectNone(ctx, (w) => `at ${size} the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
    await expectNone(ctx, (w) => `at ${size} the minimize lamp of ${w} misses a press in its 24 px square`, shortHits, lamps, HIT_REACH_PX)
    await expectNone(ctx, (parts) => `at ${size} the working window cuts off its ${parts}`, clippedControls, false)
    await expectNone(ctx, (w) => `at ${size} focusing the working window's controls failed: ${w}`, scrolledWindows)
    if (lamps === WINDOWS) await expectNone(ctx, (w) => `at ${size} the titlebar of ${w} is above the desk`, offDesk, WINDOWS)
  }
  await setFrame(ctx.page, SHORT_PHONE)
  await expectNone(ctx, (w) => `after 667x239 turned to 360x423 the minimize lamp of ${w} is covered`, coveredLamps, WINDOWS)
  await expectNone(ctx, (w) => `after 667x239 turned to 360x423 the window ${w} reaches below the top of its dock tile`, sunkWindows, WINDOWS)
  if (!(await checkDragThroughResize(ctx))) return false
  if (!(await checkRestingThroughResize(ctx))) return false
  if (!(await checkBackWindowReturns(ctx))) return false
  if (!(await openGenie(ctx, PHONE))) return false
  await expectNone(ctx, (w) => `at 390 px the minimize lamp of ${w} is covered`, coveredLamps, WINDOWS)
  await expectNone(ctx, (w) => `the minimize lamp of ${w} misses a press in the 24 px square around its centre or takes one meant for a neighbouring lamp`, shortHits, WINDOWS, HIT_REACH_PX)
  return true
}
