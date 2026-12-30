// api-regressions faults — how faultRun.mjs judges the probe's deliberate
// faults of refused content and of a press in the scene.
//
// API_REGRESSIONS_FAULT=<name> serves the library with one part broken
// (sourcePatches.mjs), and each fault runs only the case it must fail, on one
// engine: the probe stops at its first failed case, so a case named on a
// second engine would never run. svg-window-handlers and clonable-shadow
// break the copy's refusal, which both engines share, so they run on
// html-in-canvas. snapdom-clones-refused breaks only snapDOM's own clone.
// The relay is the same on both engines, so press-places-nothing runs on one.
// drag-changes-page changes nothing on snapDOM, so it runs on html-in-canvas.
// A case reports as `<engine>:<case>`.

import { faults } from './sourcePatches.mjs'

const fault = (name, engine, kind, fails) => ({
  about: faults[name].about,
  env: { API_REGRESSIONS_FAULT: name, API_ENGINES: engine, API_CASES: kind },
  cases: [`${engine}:${kind}`],
  fails,
})

export const faultGate = {
  script: 'instruments/api-regressions/run.mjs',
  faults: {
    'element-not-adopted': fault('element-not-adopted', 'html-in-canvas', 'element-source', /an adopted element must reach the scene|presentation/),
    'svg-window-handlers': fault('svg-window-handlers', 'html-in-canvas', 'svg-onresize', /a copy replaced or cleared the page's window\.onresize/),
    'clonable-shadow': fault('clonable-shadow', 'html-in-canvas', 'closed-shadow', /a copy ran the closed shadow tree's inline onload/),
    'snapdom-clones-refused': fault('snapdom-clones-refused', 'snapdom', 'snapdom-refused-content', /a snapDOM capture cloned a clonable closed shadow host/),
    'press-places-nothing': fault('press-places-nothing', 'snapdom', 'press-text', /a tap made before the code loaded must still place its caret/),
    'drag-changes-page': fault('drag-changes-page', 'html-in-canvas', 'press-text', /changed the page outside Munari's own nodes/),
    'no-dblclick': fault('no-dblclick', 'snapdom', 'press-count', /four presses in the scene must send what the page sends[^]*\n    'click 2 text',\n-   'dblclick 2 text'/),
    'count-stays-one': fault('count-stays-one', 'snapdom', 'press-count-gpu', /four presses in the scene must send what the page sends/),
  },
}
