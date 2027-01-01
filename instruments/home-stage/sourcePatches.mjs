// gate:home-stage source patches — the edits that make the gate's
// deliberate faults. A run with HOME_STAGE_FAULT=<name> passes when the gate
// fails with the failure the fault's `fails` pattern matches, and nothing else.
//
// Ownership: run.mjs serves these patches and checks the fault's failure.

const PHONE_WIDTHS = [390, 360]
const TABLET_WIDTHS = [820]

export const faults = {
  'phone-layout-scaled': {
    about: 'A phone gets the tablet\'s stage, so every demo is scaled down from a desktop window',
    fails: /^\S+ at \d+ px: the frame is \d+×\d+ px, not the \d+×\d+ px of a phone$/,
    widths: PHONE_WIDTHS,
  },
  'phone-columns-off': {
    about: 'Flight keeps its two desktop columns at phone width, so Today runs off the frame\'s right edge',
    fails: /^flight at \d+ px: \S+ ends at \d+ px in a \d+ px frame, so its layout does not fit$/,
    widths: PHONE_WIDTHS,
  },
  'plants-unclipped': {
    about: 'Liquid calendar\'s plants are no longer clipped by their SVG, so leaves run past the frame\'s right edge',
    fails: /^liquid-calendar at \d+ px: \S+ ends at \d+ px in a \d+ px frame, so its layout does not fit$/,
    widths: PHONE_WIDTHS,
  },
  'page-held': {
    about: 'Knobs contains its overscroll, so a swipe on it never scrolls the home page',
    fails: /^knobs at \d+ px: three swipes up on the demo did not scroll the page$/,
    widths: PHONE_WIDTHS,
  },
  'hand-keeps-swipes': {
    about: 'Chrome hand takes every drag inside a page that scrolls, as it does on a page of its own',
    fails: /^marble-hand at \d+ px: three swipes up on the demo did not scroll the page$/,
    widths: TABLET_WIDTHS,
  },
  'stage-unscaled': {
    about: 'The home stage never scales its frame, so a demo laid out for a desktop draws past a tablet\'s stage',
    fails: /^\S+ at \d+ px: the frame draws 1100 px wide on a \d+ px stage$/,
    widths: TABLET_WIDTHS,
  },
  'stage-origin-centered': {
    about: 'The home stage scales its frame about the frame\'s center, so a scaled demo draws off the stage\'s left edge',
    fails: /^\S+ at \d+ px: the frame draws -?\d+ px in from the stage's left and -?\d+ px from its right$/,
    widths: TABLET_WIDTHS,
  },
  'hidden-frame-focusable': {
    about: 'The home stage hides a loading frame with opacity only, so its controls stay in the tab order',
    fails: /^\S+ at \d+ px: the frame takes focus while it is hidden$/,
    widths: PHONE_WIDTHS,
  },
}

// Knobs' own scroller.
const KNOBS_SCROLLER = '.knb-page {\n  position: fixed;\n  inset: 0;\n  overflow: auto;'

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/home/homeStageLaw.ts',
    edits: [{ marker: 'if (width < NARROW_STAGE) {', replacement: 'if (width < 0) {', when: when('phone-layout-scaled') }],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/flight/flight.css',
    edits: [{ marker: 'grid-template-columns: 1fr; gap: 28px;', replacement: 'gap: 28px;', when: when('phone-columns-off') }],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/liquid-calendar/liquidCalendar.css',
    edits: [{ marker: '.lc-ground svg {', replacement: '.lc-ground svg { overflow: visible;', when: when('plants-unclipped') }],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/home/HomeStage.tsx',
    edits: [
      { marker: 'transform: `scale(${scale})`', replacement: "transform: 'none'", when: when('stage-unscaled') },
      { marker: 'inert={loaded !== demo.id}', replacement: '', when: when('hidden-frame-focusable') },
    ],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/home/home.css',
    edits: [
      { marker: 'transform-origin: 0 0; opacity: 0;', replacement: 'transform-origin: 50% 0; opacity: 0;', when: when('stage-origin-centered') },
    ],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/knobs/knobs.css',
    edits: [{ marker: KNOBS_SCROLLER, replacement: `${KNOBS_SCROLLER} overscroll-behavior: contain;`, when: when('page-held') }],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/marble-hand/marbleHand.css',
    edits: [{ marker: 'touch-action: pan-y pinch-zoom;', replacement: '', when: when('hand-keeps-swipes') }],
  },
]
