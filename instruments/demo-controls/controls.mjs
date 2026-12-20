// Demo controls — the main controls of each public demo that gate:demo-controls
// holds to the launch bar: a hit area at least 24 px each way (WCAG 2.5.8) and
// reachable by Tab.
//
// Each entry names the control and a selector for it. The gate measures the
// first copy shown on top. Content parked on a Surface has no box on the
// page, so a control a demo parks says where it is drawn: `plane` names the
// Surface whose flat mesh draws it, and the gate projects the control's centre
// through that mesh; `flat` names the parked root and the page element a flat
// /gpu Surface draws it over. Tear planner parks its sheet only on snapDOM.
// Selection has no control besides the shared Tweaks button; its interaction
// is selecting text.
//
// The list follows the catalogue's DEMOS (apps/lab/src/components/sceneCatalog.ts).
// A demo added there and not here fails the gate.

const KNOBS = { source: 'knobs-panel', mesh: 'knobs-panel-surface' }
const TEAR_SHEET = { root: 'article.tp-sheet', slot: '.tp-layer[data-top]' }

export const DEMO_CONTROLS = {
  genie: [
    { name: 'minimize lamp', sel: 'button.gen-lamp[aria-label^="minimize"]' },
    { name: 'text field', sel: 'input.gen-field' },
    { name: 'checkbox', sel: '.gen-check input[type=checkbox]' },
  ],
  flight: [
    { name: 'delete', sel: 'button.l14-del' },
    { name: 'done checkbox', sel: '.l14-check input[type=checkbox]' },
    { name: 'note field', sel: 'input.l14-note' },
    { name: 'move', sel: '.l14-card summary' },
  ],
  plume: [
    { name: 'text area', sel: 'textarea.plume-input' },
  ],
  selection: [],
  'marble-hand': [
    { name: 'theme button', sel: 'button.mh-theme-button' },
  ],
  knobs: [
    { name: 'dial', sel: '.knb-dial[role=slider]', plane: KNOBS },
    { name: 'switch', sel: 'button.knb-toggle', plane: KNOBS },
    { name: 'move handle', sel: 'button.knb-handle', plane: KNOBS },
    { name: 'resize grip', sel: '.knb-resize', plane: KNOBS },
  ],
  postcard: [
    { name: 'light handle', sel: 'button.light-handle' },
    { name: 'add a stamp', sel: 'button.min-h-11' },
    { name: 'name field', sel: '.postcard-page input' },
    { name: 'lift', sel: 'button.postcard-btn' },
  ],
  logo: [
    { name: 'renderer button', sel: '.logo-renderer button' },
  ],
  'review-notes': [
    { name: 'stick grip', sel: 'button.rn-grip' },
    { name: 'note text', sel: 'textarea.rn-note-text' },
    { name: 'resolved', sel: '.rn-resolve input[type=checkbox]' },
    { name: 'turn to note', sel: 'button.rn-placeholder' },
  ],
  'tear-planner': [
    { name: 'task checkbox', sel: 'input.tp-check:not(:disabled)', flat: TEAR_SHEET },
    { name: 'task field', sel: 'input.tp-task', flat: TEAR_SHEET },
    { name: 'tear off', sel: 'button.tp-tear' },
  ],
}
