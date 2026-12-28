// gate:no-gpu faults — how faultRun.mjs judges each deliberate fault of the
// gate. Each fault's edit and description live in sourcePatches.mjs; this
// module names the demos that must catch it and the failure they report.

import { faults } from './sourcePatches.mjs'

const THREE_JS_DEMOS = ['genie', 'plume', 'marble-hand', 'knobs', 'logo', 'review-notes']
const GPU_DEMOS = ['flight', 'selection', 'tear-planner', 'quick-settings']

export const faultGate = {
  script: 'instruments/no-gpu/run.mjs',
  faults: {
    'start-refusal-unreported': {
      about: faults['start-refusal-unreported'].about,
      env: { NO_GPU_FAULT: 'start-refusal-unreported' },
      cases: THREE_JS_DEMOS,
      fails: /^stayed on Loading: /,
      passes: ['flags', ...GPU_DEMOS, 'postcard'],
    },
    'canvas-refusal-unregistered': {
      about: faults['canvas-refusal-unregistered'].about,
      env: { NO_GPU_FAULT: 'canvas-refusal-unregistered' },
      cases: ['plume', 'marble-hand', 'knobs'],
      fails: /^named no reason: the notice is missing$/,
      passes: ['flags', 'genie', 'logo', 'review-notes', ...GPU_DEMOS, 'postcard'],
    },
    'refused-canvas-covers-page': {
      about: faults['refused-canvas-covers-page'].about,
      env: { NO_GPU_FAULT: 'refused-canvas-covers-page' },
      // Logo's wordmark stacks above its canvas, so the layer
      // leaves them showing (M2, 2026-12-20).
      cases: ['genie', 'plume', 'marble-hand', 'knobs', 'review-notes'],
      fails: /^empty stage: /,
      passes: ['flags', 'logo', ...GPU_DEMOS, 'postcard'],
    },
    'renderer-picker-shown': {
      about: faults['renderer-picker-shown'].about,
      env: { NO_GPU_FAULT: 'renderer-picker-shown' },
      cases: ['logo'],
      fails: /^offers a renderer that cannot start: /,
      passes: ['flags', 'genie', 'plume', 'marble-hand', 'knobs', 'review-notes', ...GPU_DEMOS, 'postcard'],
    },
  },
}
