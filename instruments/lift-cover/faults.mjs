// lift-cover faults — the deliberate faults and stresses the fixture serves, and the timing
// each needs. sourcePatches.mjs holds the edits that make each one; switchVerdict.mjs says
// what each switch must show under it. The root fixture's faults live in rootFaults.mjs.
//
// Each fault acts on gpu-studio's backdrop pair, where Glass Refract sits over
// Backdrop Signal, and forces one case on the glass. `late-glass` is a stress
// with no case: it makes the glass land last, which the landing law
// (decisions.md #111) must absorb.

import { rootFaults } from './rootFaults.mjs'

// The stress is timed, not counted in frames, because the card below waits on a ms
// clock. 20 frames took about 330 ms on m2, while on CI the card below waited 521 to
// 849 ms before the 500 ms bound released it (2026-12-10). The 750 ms run from the
// submission on which the card below first could draw, where its wait starts. Timed from
// the glass's own first chance to draw, the card's wait also took in the glass's warm-up:
// up to 1,387 ms on CI, so one frame over about 600 ms in that warm-up released the card
// at its bound while the glass was still held. Timed from the card's wait, the glass is
// free to land on any submission where the card has waited its 2 s.
const LATE_GLASS_MS = 750
const lateGlass = { ms: LATE_GLASS_MS, withhold: true }
// `offscreen-glass` keeps the glass's page box on screen and sets its scene pose off the
// canvas from its first `gl` tick through one submission on which the card below could
// draw; the card below lifts until that tick (pageRecorder.mjs). A draw there shows
// nothing, so the glass cannot land, but its page copy still shows and the card below
// must wait for it (decisions.md #111).
const offscreenGlass = { offscreen: true }

// `short-landing-wait` once held the glass for the late-glass 750 ms, and showed only if
// a submission fell between the card's 250 ms bound and that 750 ms. A frame that ran
// past both landed the two together: on CI (run 48654171392) Backdrop Signal waited
// 784 ms and showed nothing in 1 snapDOM DPR 2 switch in 8, and one 800 ms busy frame at
// the start of its wait did the same in 7 of 8 switches on m2 (2026-12-10). So the glass
// is held in submissions instead: until the one after the card starts waiting, whose
// frame stalls past the bound. The card then lands at its bound one submission before
// the glass can. With the 2 s bound the card still waits on that submission, and the two
// land together. Its case comes at that 250 ms bound, which a slow frame can push past 2 s
// into the wait, so it declares `showsAtBound`.
const WAIT_STALL_MS = 1000

// Three stresses take the glass past the 2 s bound (decisions.md #111). Under
// `failed-glass` its material rejects, so it can never land, and the card below must not
// wait for it. Under `stalled-glass` the glass lifts for 8 s and Backdrop Signal enters
// the scene 2.5 s after the tab opens; the card below must wait out its own bound for
// the slow lift above it, however long that lift has run. `slow-stalled-glass` also
// slows every frame by 240 ms, to about 4 frames a second, where the bound must still
// be timed in ms: a clock summed from frame steps, capped at 100 ms (decisions.md #114),
// reads under half of the time that passed. Before the fix, the card below waited 1,917 to 1,970 ms for the
// failed glass, and 0 ms under the full-rate stall (m2, 2026-12-10). The faults among them
// show their case only once the card below waits out its bound, so they declare
// `showsAtBound`; every other fault must show its case before the bound.
const STALLED_GLASS = { liftMs: 8000, frameMs: 0 }
const SLOW_STALLED_GLASS = { liftMs: 8000, frameMs: 240 }
export const LATE_SIGNAL_MS = 2500
// `reveal-signal` mounts Backdrop Signal 500 ms after the tab opens, inside a
// `SurfaceReveal` of its own, while Glass Refract above it lifts until 1 s after
// the card first could draw. The glass is outside that section, so the section opens
// only once the landing law lands its member with the glass, inside the law's 2 s
// bound (decisions.md #111). `reveal-signal-unseen` leaves section members out of
// the law and must show landed-first. The lift once ran 1.5 s from the glass's own
// first chance to draw; on a cold switch on CI, with submissions 205 ms apart, the
// card first could draw after the glass had landed, and the unseen fault showed no
// case (run 49144863184, 2026-12-13). Timed from the card, the glass still lifts
// for 1 s after the card is ready, however slow its first capture and compile are.
const REVEAL_GLASS = { liftMs: 1000, frameMs: 0, fromBelow: true }
export const REVEAL_SIGNAL_MS = 500
export const FAULTS_WITH_FAILED_GLASS = ['failed-glass', 'failed-glass-holds']
// `reveal-video-glass` opens the materials tab with `entry=together`, so the tab's content is a
// reveal section that waits for its members up to its 1.5 s deadline (decisions.md #108). The
// glass's video source is set 2.5 s in, so the deadline releases the section while the glass
// still prepares and holds the page, and the section opens on a submission where Backdrop
// Signal, ready since the tab opened, first could land over it (#111). The glass must land
// inside Backdrop Signal's 2 s bound. `reveal-video-glass-unseen` leaves out the page holds of
// members whose section still decides, so Backdrop Signal lands over the glass's page copy on
// the submission that opens the section.
const REVEAL_VIDEO_LATE_MS = 2500

// `slow-finish` gives Glass Refract the lab's frosted glass finish in place of its manifest,
// and holds back the finish module's first load, so the glass lifts on its stand-in handle
// (surfaceMaterialSlot.ts) for that long. The module loads once per page, so only the first
// switch of a load sees it. The hold runs from the submission on which the card below first
// could draw, as late-glass's does. Timed from the module's first request, it ran out before
// the card could draw when frames were slow: with Chrome on m2's efficiency cores under load,
// submissions 355 to 656 ms apart, `slow-finish-unseen` showed no case in 2 of 2 switches
// (2026-12-11). The module's import and the glass's compile now fall inside the card's wait.
// Under that load they alone take the card to its bound: with the hold at 750 ms or 250 ms
// it waited 2,041 to 2,329 ms, and covered the glass after it in 7 of 8 switches, for 1 to
// 3 submissions. There the stress is judged by the limit on covers after the bound
// (coverCases.ts). At full rate the card waits about 800 ms.
export const SLOW_FINISH_MS = 750
const slowFinish = { ms: SLOW_FINISH_MS, finish: true }
export const SLOW_FINISH_FAULTS = ['slow-finish', 'slow-finish-unseen']
// `video-glass` puts a muted video in the glass. An exclusive Surface stays on the page,
// out of the scene, while its video snapshot prepares (surfaceVideoSnapshot.ts), and
// `late-video-glass` sets the video's source late, as a slow network would. Only the
// native engine prepares a video, so both run on it alone. The source comes a set time after
// the card below first could draw, as late-glass's hold does. It once came 750 ms after the
// tab opened. On a cold switch on CI, with submissions 446 ms apart, the card waited 952 ms,
// most likely for a glass already lifting, and `late-video-glass-unseen` showed no case (run
// 52145701534, 2026-12-27). With the card held back until the glass lifted, it showed none in 28
// of 28 switches on an M5; timed from the card, it showed in 28 of 28. CI's cards already waited
// up to 2.3 s for a source set 750 ms after the tab opened, so it now comes only 250 ms after the
// card.
const LATE_VIDEO_MS = 250
const lateVideo = { ms: LATE_VIDEO_MS, video: true }
// `failed-finish-video-glass` gives the glass the lab's frosted glass finish and a video whose
// source never comes within the switch, and fails the finish module's load, as a network
// error would. The glass will never land, so its page hold must not hold back the card below
// (#111); the card lands at once over the glass's page copy. `failed-finish-video-glass-holds`
// keeps the hold of a Surface whose material failed, so the card waits out the bound.
const NEVER_MS = 60000
// `fold-video-glass` opens the materials tab as one reveal section in a window that ends
// FOLD_PX below Backdrop Signal's top, so the glass, 14 px lower, and the part of its page box
// the card would cover lie in the canvas's overscan band, outside the window. Its video source
// comes 2.5 s after the card first could draw. The glass is not in view, so its section does not
// wait for it; the card below must land at once, since a cover there hides nothing anyone sees
// (#111). `fold-video-glass-unseen` compares the whole canvas, overscan included, so the card
// waits out the bound and its section stays shut until its deadline. The source outlasts the
// 2 s bound whenever the card is ready. Set 2.5 s after the tab opened, it let the glass land too
// early once the card was ready 1 s in, and the card waited 1.6 s (M5, 2026-12-27).
const FOLD_VIDEO_LATE_MS = 2500
const foldVideo = { ms: FOLD_VIDEO_LATE_MS, video: true }
export const FOLD_PX = 7

// The landing law's bound (decisions.md #111). The `short-landing-wait` marker is built from
// it, so sourcePatches.test.ts fails when surfaceLanding.ts changes the bound and this copy
// does not. switchVerdict.mjs tells a cover after it from an early one, and the wait bounds below
// derive from it.
export const LANDING_WAIT_MS = 2000

const SHORT_WAIT_MS = 500
// A wait's upper bound is checked on how long the law withheld the card (`heldMs`), which
// a long frame after the release does not lengthen; 100 ms is the timer's slack. Its lower
// bound is checked on the whole wait, because at 4 frames a second the last withheld submission
// can fall up to one frame, 240 ms, short of the bound. `frame-clock-wait` must break the upper
// bound, so it is checked on `heldMs` too.
const BOUND_WAIT_MS = { over: LANDING_WAIT_MS - 200, under: LANDING_WAIT_MS + 100 }
const STALLED_SWITCH_MS = STALLED_GLASS.liftMs + 2000


export const faults = {
  ...rootFaults,
  'late-glass': { caseId: null, hold: lateGlass, description: 'the glass keeps its page copy until 750 ms after the card below first could draw, so the landing law must hold the card below until the glass can land' },
  'landed-first': { caseId: 'landed-first', hold: lateGlass, description: 'late-glass with the landing law switched off, so the card below lands while the glass still lifts' },
  'offscreen-glass': { caseId: null, hold: offscreenGlass, description: 'the card below lifts until the glass first reaches gl, and the glass then sits off the canvas through one submission on which the card below could draw, while its page box shows, so the landing law must hold the card below until the glass can land' },
  'offscreen-glass-unseen': { caseId: 'landed-first', hold: offscreenGlass, description: 'offscreen-glass with a Surface whose pose is off the canvas left out of the frame while it holds the page, so the landing law never sees it' },
  'video-glass': { caseId: null, engines: ['native'], video: { lateMs: 0 }, description: 'the glass holds a muted video, so it stays on the page while its video snapshot prepares' },
  'late-video-glass': { caseId: null, engines: ['native'], video: { lateMs: 0 }, hold: lateVideo, description: `video-glass with the video's source set ${LATE_VIDEO_MS} ms after the card below first could draw` },
  'late-video-glass-unseen': { caseId: 'held-on-page', alsoShows: ['landed-before-lift'], engines: ['native'], video: { lateMs: 0 }, hold: lateVideo, description: 'late-video-glass with page holds left out of the landing law, so the card below lands over the glass while its video prepares, and is still over it while it lifts' },
  'short-landing-wait': { caseId: 'landed-first', showsAtBound: true, waitStallMs: WAIT_STALL_MS, waitOverMs: WAIT_STALL_MS, description: 'the landing bound at 250 ms; the glass keeps its page copy until the submission after the card below starts waiting, and the frame that starts the wait runs 1 s, so the card lands at its bound a submission before the glass can' },
  'landed-before-lift': { caseId: 'landed-before-lift', alsoShows: ['held-on-page'], description: 'the glass enters the scene 1.5 s after mount, so the card below has landed when the glass lifts; until then the glass is on the page under it' },
  'held-on-page': { caseId: 'held-on-page', description: 'the glass never enters the scene, so it stays on the page under the card below' },
  'failed-glass': { caseId: 'held-on-page', waitUnderMs: SHORT_WAIT_MS, switchMs: 4000, description: 'the glass material rejects, so its lift ends and it stays on the page; the card below must land at once, and it hides the glass\'s page copy where they overlap, as it would after any wait' },
  'failed-glass-holds': { caseId: 'landed-first', showsAtBound: true, waitOverMs: BOUND_WAIT_MS.over, switchMs: 4000, description: 'failed-glass with the failed lift kept going and kept as a landing candidate, so the card below waits out the bound' },
  'stalled-glass': { caseId: 'landed-first', showsAtBound: true, stall: STALLED_GLASS, waitOverMs: BOUND_WAIT_MS.over, waitUnderMs: BOUND_WAIT_MS.under, switchMs: STALLED_SWITCH_MS, description: 'the glass lifts for 8 s, and the card below enters 2.5 s in; it waits 2 s for the glass, then lands and hides the glass until the glass lands' },
  'lift-age-release': { caseId: 'landed-first', stall: STALLED_GLASS, waitUnderMs: SHORT_WAIT_MS, switchMs: STALLED_SWITCH_MS, description: 'stalled-glass where a lift older than the bound stops holding back the Surfaces below it, so the card below lands at once' },
  'slow-stalled-glass': { caseId: 'landed-first', showsAtBound: true, stall: SLOW_STALLED_GLASS, minFrameMs: 200, waitOverMs: BOUND_WAIT_MS.over, waitUnderMs: BOUND_WAIT_MS.under, switchMs: STALLED_SWITCH_MS, description: 'stalled-glass at about 4 frames a second' },
  'slow-finish': { caseId: null, switches: 1, hold: slowFinish, description: `Glass Refract draws a finish whose module loads ${SLOW_FINISH_MS} ms after the card below first could draw; the card below must wait for the glass while it loads` },
  'slow-finish-unseen': { caseId: 'landed-first', switches: 1, hold: slowFinish, description: 'slow-finish with no stand-in for the loading finish, so the glass has no material and the landing law never sees it' },
  'reveal-video-glass': { caseId: null, engines: ['native'], video: { lateMs: REVEAL_VIDEO_LATE_MS }, entry: 'together', description: `the materials tab opens as one reveal section, and the glass's video source is set ${REVEAL_VIDEO_LATE_MS} ms in, past the section's deadline; Backdrop Signal must not land over the glass's page copy on the submission that opens the section` },
  'reveal-video-glass-unseen': { caseId: 'held-on-page', alsoShows: ['landed-before-lift'], engines: ['native'], video: { lateMs: REVEAL_VIDEO_LATE_MS }, entry: 'together', description: 'reveal-video-glass with the page holds of members whose section still decides left out of the landing law, so the card below lands over the glass while its video prepares' },
  'failed-finish-video-glass': { caseId: 'held-on-page', engines: ['native'], video: { lateMs: NEVER_MS }, failedFinish: true, waitUnderMs: SHORT_WAIT_MS, description: 'the glass prepares a video while its finish module fails to load, so it will never land; the card below must land at once over its page copy' },
  'failed-finish-video-glass-holds': { caseId: 'held-on-page', showsAtBound: true, engines: ['native'], video: { lateMs: NEVER_MS }, failedFinish: true, waitOverMs: BOUND_WAIT_MS.over, description: 'failed-finish-video-glass with the page hold kept for a Surface whose material failed, so the card below waits out the bound' },
  'fold-video-glass': { caseId: null, engines: ['native'], video: { lateMs: 0 }, hold: foldVideo, entry: 'together', fold: true, waitUnderMs: SHORT_WAIT_MS, description: 'the window ends between Backdrop Signal\'s top and the glass, which prepares its video below the window; the card below must land at once, as its cover over the glass lies outside the window' },
  'fold-video-glass-unseen': { caseId: null, engines: ['native'], video: { lateMs: 0 }, hold: foldVideo, entry: 'together', fold: true, waitOverMs: BOUND_WAIT_MS.over, description: 'fold-video-glass with the landing law comparing the whole canvas, overscan included, so the card below waits out the bound for a cover no one sees' },
  'reveal-signal': { caseId: null, stall: REVEAL_GLASS, reveal: true, description: 'the card below mounts 500 ms in inside its own reveal section while the glass, outside the section, lifts until 1 s after the card first could draw; the section must not open over the glass\'s page copy' },
  'reveal-signal-unseen': { caseId: 'landed-first', stall: REVEAL_GLASS, reveal: true, description: 'reveal-signal with every reveal section member left out of the landing law, so the section opens over the glass\'s page copy' },
  'frame-clock-wait': { caseId: null, stall: SLOW_STALLED_GLASS, minFrameMs: 200, heldOverMs: BOUND_WAIT_MS.under, switchMs: STALLED_SWITCH_MS, description: 'slow-stalled-glass with the card below timed by the frame clock, so its 2 s wait outlasts the 8 s stall and it lands with the glass' },
}