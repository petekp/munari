// Demo controls — the main controls of each public demo that gate:demo-controls
// holds to the launch bar: a hit area at least 24 px each way (WCAG 2.5.8) and
// reachable by Tab.
//
// Each entry names the control and a selector for it. The gate measures the
// first copy shown on top. Content parked on a Surface has no box on the
// page. A control parked on a core-binding Surface says where it is drawn:
// `plane` names the Surface whose flat mesh draws it, and the gate projects
// the control's centre through that mesh. A /gpu Surface draws its parked root
// over its page slot, which the gate finds on its own.
// A phone's Knobs panel leaves out its handle and its grip.
// Selection has no control besides the shared Tweaks button; its interaction
// is selecting text.
//
// The list follows the catalogue's DEMOS (apps/lab/src/components/sceneCatalog.ts).
// A demo added there and not here fails the gate.

const KNOBS = { source: 'knobs-panel', mesh: 'knobs-panel-surface' }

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
    { name: 'move handle', sel: 'button.knb-handle', plane: KNOBS, desktopOnly: true },
    { name: 'resize grip', sel: '.knb-resize', plane: KNOBS, desktopOnly: true },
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
  'quick-settings': [
    { name: 'search', sel: '.qs-search input' },
    { name: 'volume', sel: '.qs-level[data-level="volume"] input' },
    { name: 'start focus', sel: '.qs-play' },
    { name: 'wallpaper', sel: '.qs-swatches button' },
    { name: 'toggle results', sel: 'button.qs-fold' },
    { name: 'resize', sel: 'button.qs-grip' },
    { name: 'reset', sel: 'button.qs-reset' },
  ],
  'tear-planner': [
    { name: 'task checkbox', sel: 'input.tp-check:not(:disabled)' },
    { name: 'task field', sel: 'input.tp-task' },
    { name: 'tear off', sel: 'button.tp-tear' },
  ],
}

// What a demo shows once its opening has finished, for a demo whose opening
// moves a listed control. The gate waits until `count` elements matching
// `sel` are shown before it locates any control. Review notes flies its two
// pinned notes from the thread onto the teapot once the scene holds them, and
// each leaves a placeholder in its place in the thread. Located before then,
// the first note's grip leaves from under the pointer, and the move reaches
// the empty slot (snapDOM on CI, 2026-12-20).
export const DEMO_OPENINGS = {
  'review-notes': { what: 'the two pinned notes on the teapot', sel: 'button.rn-placeholder:not([hidden])', count: 2 },
}
