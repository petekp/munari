// probe:gpu-direct-media faults — how faultRun.mjs judges each deliberate
// fault of the check. Each fault's edit and description live in
// sourcePatches.mjs; this module names the cases that must catch it and the
// failure they report.
//
// bad-fit leaves 'contain' with no size rule, so nothing is drawn: a <video>
// computes to 'contain' by default, so its case fails beside the two images.

import { faults } from './sourcePatches.mjs'

const VIDEO = 'video live RGB, click/parent/cursor, aria-label, pause idle-zero, and round-trip'

const fault = (name, cases, fails) => ({
  about: faults[name].about,
  env: { DIRECT_MEDIA_FAULT: name },
  cases,
  fails,
})

export const faultGate = {
  script: 'instruments/gpu-direct-media/run.mjs',
  faults: {
    'bad-fit': fault('bad-fit', ['img contain', 'img scale-down 20% 80%', VIDEO], /^(pixel mismatch: |Timed out waiting for video phase red; )/),
    'no-video-frames': fault('no-video-frames', [VIDEO], /^Timed out waiting for video phase green; /),
    'no-media-box': fault('no-media-box', ['small-img keeps own box (not stretched)', 'inline-img keeps own box (with baseline gap)'], /^slot-(small|inline) mismatch: /),
  },
}
