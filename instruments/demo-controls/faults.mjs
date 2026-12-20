// demo-controls faults — how faultRun.mjs judges the deliberate faults of
// gate:demo-controls (sourcePatches.mjs). Each runs one demo on one engine and
// viewport, so the run is short; the catalogue case must still pass.

import { faults } from './sourcePatches.mjs'

const fault = (name, demo, fails) => ({
  about: faults[name].about,
  env: { FAULT: name, DEMOS: demo, ENGINE: 'html-in-canvas', VIEWPORTS: 'desktop' },
  cases: [`${demo} desktop html-in-canvas`],
  fails,
  passes: ['catalogue'],
})

export const faultGate = {
  script: 'instruments/demo-controls/run.mjs',
  faults: {
    'small-grip': fault('small-grip', 'review-notes', /^stick grip: hit area \d+ x \d+ px, under 24$/),
    untabbable: fault('untabbable', 'tear-planner', /^tear off: Tab never reaches it$/),
  },
}
