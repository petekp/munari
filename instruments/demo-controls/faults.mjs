// demo-controls faults — how faultRun.mjs judges the deliberate faults of
// gate:demo-controls (sourcePatches.mjs). Each runs one demo on one engine and
// viewport, so the run is short; the catalogue case must still pass.

import { faults } from './sourcePatches.mjs'

const fault = (name, demo, fails, viewport = 'desktop') => ({
  about: faults[name].about,
  env: { FAULT: name, DEMOS: demo, ENGINE: 'html-in-canvas', VIEWPORTS: viewport },
  cases: [`${demo} ${viewport} html-in-canvas`],
  fails,
  passes: ['catalogue'],
})

export const faultGate = {
  script: 'instruments/demo-controls/run.mjs',
  faults: {
    'small-grip': fault('small-grip', 'review-notes', /^stick grip: hit area \d+ x \d+ px, under 24$/),
    'grip-23': fault('grip-23', 'review-notes', /^stick grip: hit area 23 x \d+ px, under 24$/),
    'handle-20': fault('handle-20', 'knobs', /^move handle: hit area \d+ x 2[0-3] px, under 24$/, 'phone'),
    untabbable: fault('untabbable', 'tear-planner', /^tear off: Tab never reaches it$/),
    'opening-never-lands': fault('opening-never-lands', 'review-notes', /^opening: the two pinned notes on the teapot not shown within 30 s; /),
  },
}
