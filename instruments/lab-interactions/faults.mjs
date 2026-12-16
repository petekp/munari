// lab-interactions faults — how faultRun.mjs judges the deliberate faults of
// gate:lab-interactions.
//
// LAB_FAULT=<name> serves the lab with one behavior broken
// (sourcePatches.mjs), and the gate runs only the cases the fault names. Each
// Flight and Knobs step is a case named for its function in flight.mjs or
// knobs-pointer.mjs, and the touch-target part reports as `touch targets`.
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
    'flick-ignored': fault('flick-ignored', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked toward Today and released over Queue, landed in queue/),
    'flick-aims-slot': fault('flick-aims-slot', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked into Today, landed in slot \d+, not slot \d+ level with the release/),
    'late-release-slows': fault('late-release-slows', ['flickLandsWhereAimed', 'touchFlickLandsWhereAimed'], /flicked toward Today and released over Queue, landed in queue/),
    'touch-targets-off': fault('touch-targets-off', ['touch targets'], /takes taps across only/),
    'touch-targets-over-neighbours': fault('touch-targets-over-neighbours', ['touch targets'], /another control takes \d+ of \d+ points/),
    'style-header-unwrapped': fault('style-header-unwrapped', ['touch targets'], /Style's header on a small phone: "\w+" reaches past the viewport edge/),
    'surface-touch-action-ignored': fault('surface-touch-action-ignored', ['touchDialDragHolds'], /a touch drag on a dial (was cancelled|reached it as [0-9] of 4 moves and 0 releases)/),
    'surface-touch-blocks-scroll': fault('surface-touch-blocks-scroll', ['touchScrollsPastSurface'], /swipe on a dial label left the page at/),
  },
}
