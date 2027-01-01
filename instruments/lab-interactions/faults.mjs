// lab-interactions faults — how faultRun.mjs judges the deliberate faults of
// gate:lab-interactions.
//
// LAB_FAULT=<name> serves the lab with one behavior broken
// (sourcePatches.mjs), and the gate runs only the cases the fault names. Each
// Flight and Knobs step is a case named for its function in flight.mjs or
// knobs-pointer.mjs; the touch-target part reports as `touch targets`, and the
// bar wordmark part as `bar wordmark`.
// `page errors`, which every run reports, is the case that must pass.

import { faults } from './sourcePatches.mjs'

const fault = (name, cases, fails) => ({
  about: faults[name].about,
  env: { LAB_FAULT: name },
  cases,
  fails,
  passes: ['page errors'],
})

export const faultGate = {
  script: 'instruments/lab-interactions/run.mjs',
  faults: {
    'surface-capture-off': fault('surface-capture-off', ['dialDragLeavesSlab'], /reached the dial as 0 of 8 moves off the slab/),
    'one-flight': fault('one-flight', ['twoCardsAirborne', 'stackedCardTakesPress'], /one card in the air blocked another|did not hold c\d and c\d at altitude/),
    'flat-stack': fault('flat-stack', ['stackedCardTakesPress'], /took the press where they overlap, not/),
    'outside-press-acts': fault('outside-press-acts', ['outsidePressLandsFloat', 'touchOutsidePressLandsFloat'], /outside a floating card acted on|outside the floating c1 did not land it/),
    'outside-click-acts': fault('outside-click-acts', ['outsidePressLandsFloat', 'touchOutsidePressLandsFloat'], /let its click toggle/),
    'move-snaps-home': fault('move-snaps-home', ['moveFliesHome', 'secondMoveCancels', 'deletedCardMoveStaysShut', 'tabAwayKeepsMoveShut'], /Move on a floating card took it home in \d+ ms|Move did not send it home|Move on c\d did not land the floating c1/),
    'move-opens-early': fault('move-opens-early', ['moveFliesHome', 'secondMoveCancels', 'moveWaitsForCrumple'], /opened its panel while c1 was still in the air|presses on c1's Move reached its summary while c1 flew home|opened while \w+ was still crumpling off the board/),
    'second-move-reopens': fault('second-move-reopens', ['secondMoveCancels'], /opened its panel once it landed, instead of cancelling/),
    'move-steals-focus': fault('move-steals-focus', ['tabAwayKeepsMoveShut'], /opened or took focus back after Tab moved on/),
    'move-ignores-crumple': fault('move-ignores-crumple', ['moveWaitsForCrumple'], /opened while \w+ was still crumpling off the board/),
    'refusal-ignored': fault('refusal-ignored', ['refusedCardLeaves'], /which the scene refused, was never deleted/),
    'claim-drops-burst': fault('claim-drops-burst', ['genie burst drags'], /burst flick up from quadrato's dock tile sprang back to the dock/),
    'press-readies-nothing': fault('press-readies-nothing', ['genie readied press'], /quadrato, pulled down after a held press, left the page at the canvas's drawing \d+, not at its first/),
    'settle-keeps-focus': fault('settle-keeps-focus', ['genie settle focus'], /dragged back into the dock left focus on div\.gen-slot, not its dock tile; .*let go with Escape left focus on tile, not its minimize lamp/),
    'flick-ignored': fault('flick-ignored', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked toward Today and released over Queue, landed in queue/),
    'flick-aims-slot': fault('flick-aims-slot', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked into Today, landed in slot \d+, not slot \d+ level with the release/),
    'late-release-slows': fault('late-release-slows', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked toward Today and released over Queue, landed in queue/),
    'phone-two-columns': fault('phone-two-columns', ['phoneBoardFits'], /at 390 px the board runs \d+ px past the right edge/),
    'phone-drops-in-queue': fault('phone-drops-in-queue', ['phoneDragStaysInToday'], /on a phone, c5 dragged below c6 left Today c6,c7,c8 and Queue/),
    'touch-drags-anywhere': fault('touch-drags-anywhere', ['touchScrollsFromBody'], /a swipe on c2's body lifted the card/),
    'airborne-board-pans': fault('airborne-board-pans', ['swipeWhileFloatingLandsOnly'], /a swipe on c2 while c1 floated scrolled the board/),
    'move-closes-on-touch': fault('move-closes-on-touch', ['touchScrollsFromBody'], /a swipe on c2's body closed its open Move panel/),
    'move-closes-on-scroll': fault('move-closes-on-scroll', ['touchScrollsFromBody'], /a swipe on c2's body closed its open Move panel/),
    'card-refuses-pan': fault('card-refuses-pan', ['touchScrollsFromBody'], /a swipe on c2's body scrolled the board -?\d+ px, not about 240/),
    'touch-del-hidden': fault('touch-del-hidden', ['touchDeleteTarget'], /on a touch screen the ✕ is hidden/),
    'touch-del-small': fault('touch-del-small', ['touchDeleteTarget'], /on a touch screen the ✕ takes presses across \d+ by \d+ px, under WCAG 2\.5\.8's 24 px/),
    'touch-del-over-title': fault('touch-del-over-title', ['touchDeleteTarget'], /the ✕ takes presses on the top edge of its card's title/),
    'undo-loses-place': fault('undo-loses-place', ['undoRestoresCard'], /Undo put c2 back out of place \(Queue c1,c3,c4,c2\)/),
    'restore-stays-empty': fault('restore-stays-empty', ['restoreEmptyBoard'], /Restore the board did not bring back all eight cards/),
    'edge-scroll-off': fault('edge-scroll-off', ['phoneEdgeScroll'], /c1 held at the bottom edge for 1\.2 s scrolled the board 0 px/),
    'edge-scroll-stale': fault('edge-scroll-stale', ['phoneEdgeScroll'], /the board scrolled \d+ px under c1 at the bottom edge, but c1 kept its place \d/),
    'slide-off-deletes': fault('slide-off-deletes', ['deleteCards'], /a press that slid off the ✕ before the card balled up deleted c1/),
    'relay-click-deletes': fault('relay-click-deletes', ['floatingDeleteCallOff'], /a press that dragged the floating c1 off before it balled up deleted it/),
    'crush-ignores-drag': fault('crush-ignores-drag', ['deleteCards'], /c1's crush ran on from \d\.\d\d s to \d\.\d\d s while the hand that slid off the ✕ stayed down/),
    'escape-misses-move-panel': fault('escape-misses-move-panel', ['deleteCards'], /Escape while \S+'s Move panel had focus did not call c1's delete off/),
    'refused-press-kept': fault('refused-press-kept', ['refusedCardLeaves'], /a still press on the ✕ of \S+, which the scene refused mid-press, did not delete it at the click/),
    'crumple-keeps-press-origin': fault('crumple-keeps-press-origin', ['floatingDeleteCallOff'], /a click on the floating c1's ✕ did not delete it/),
    'touch-targets-off': fault('touch-targets-off', ['touch targets'], /takes taps across only/),
    'touch-targets-over-neighbours': fault('touch-targets-over-neighbours', ['touch targets'], /another control takes \d+ of \d+ points/),
    'style-header-unwrapped': fault('style-header-unwrapped', ['touch targets'], /Style's header on a small phone: "\w+" reaches past the viewport edge/),
    'narrow-header-wordmark-full': fault('narrow-header-wordmark-full', ['touch targets'], /(Home|Why|Architecture)'s header on a small phone: "[^"]+" reaches past the viewport edge/),
    'panel-message-shifts': fault('panel-message-shifts', ['tweak panel'], /the tweak panel's Reset and Copy moved from/),
    'panel-hint-room-dropped': fault('panel-hint-room-dropped', ['tweak panel'], /marble-hand: the tweak panel's Reset and Copy moved from/),
    'panel-undo-any-control': fault('panel-undo-any-control', ['tweak panel'], /Undo with a tweak panel slider focused left/),
    'panel-number-field-kept': fault('panel-number-field-kept', ['tweak panel'], /^(?=.*Undo in a field outside the tweak panel set [^;]+ value from)(?=.*after the page lost focus with a tweak panel field focused, Undo in a field outside the panel set [^;]+ value from)/),
    'panel-field-kept-after-away': fault('panel-field-kept-after-away', ['tweak panel'], /^(?=.*after the page lost focus with a tweak panel field focused, Undo in a field outside the panel set [^;]+ value from)(?=.*after the page lost focus with a tweak panel field focused, Undo in a field outside the panel set [^;]+ hex from)/),
    'panel-field-kept': fault('panel-field-kept', ['tweak panel'], /^(?=.*Undo in a field outside the tweak panel set [^;]+ value from)(?=.*Undo in a field outside the tweak panel set [^;]+ hex from)/),
    'panel-undo-leaves-field': fault('panel-undo-leaves-field', ['tweak panel'], /changed the text of a field outside the tweak panel/),
    'panel-undo-refused': fault('panel-undo-refused', ['tweak panel'], /not its own earlier/),
    'panel-reset-message-dropped': fault('panel-reset-message-dropped', ['tweak panel'], /^(?=.*plume: Reset showed [^;]+ never "Defaults restored\.")(?=.*marble-hand: Reset showed [^;]+ never "Defaults restored\.")/),
    // Plume only. On Marble Hand the fault's clearing timer often fires late:
    // under the check's 750 ms Reset hold, when the timer was due at most
    // 750 ms after the first frame, its message showed 109 to 1,372 ms in 6
    // runs, too close to the bar. Plume's showed 735 to 760 ms (m2 Linux
    // container, 2026-12-19).
    'panel-message-timed-from-press': fault('panel-message-timed-from-press', ['tweak panel'], /plume: (the tweak panel's "Defaults restored\." cleared \d+ ms after|Reset showed [^;]+ never "Defaults restored\.")/),
    'panel-copy-fallback-inline': fault('panel-copy-fallback-inline', ['tweak panel'], /Reset and Copy moved from [^;]+ while the copy fallback showed/),
    'panel-copy-fallback-not-modal': fault('panel-copy-fallback-not-modal', ['tweak panel'], /Reset could take focus while the copy fallback showed/),
    'panel-copy-fallback-escape-closes-panel': fault('panel-copy-fallback-escape-closes-panel', ['tweak panel'], /Escape in the copy fallback left [^;]*"panelOpen":false/),
    'tweaks-drops-focus': fault('tweaks-drops-focus', ['other scenes'], /logo: pressing Enter on the tuning panel's (Tweaks|Hide) button left focus on body/),
    'bar-wordmark-starts-awake': fault('bar-wordmark-starts-awake', ['bar wordmark'], /bar wordmark: asked for \d+ frames in \d+ ms with no input/),
    'contents-rows-close': fault('contents-rows-close', ['touch targets'], /(Why|Style)'s contents on a phone: "[^"]+" takes taps across only/),
    'surface-touch-action-ignored': fault('surface-touch-action-ignored', ['touchDialDragHolds'], /a touch drag on a dial (was cancelled|reached it as [0-9] of 4 moves and 0 releases)/),
    'surface-touch-blocks-scroll': fault('surface-touch-blocks-scroll', ['touchScrollsPastSurface'], /swipe on a dial label left the page at/),
    'rest-keeps-drawing': fault('rest-keeps-drawing', ['knobsRestsIdle'], /knobs kept drawing at rest/),
  },
}
