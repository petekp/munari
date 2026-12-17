// gate:home-stage source patches — the edits that make the gate's
// deliberate faults. A run with HOME_STAGE_FAULT=<name> passes when the gate
// fails with the failure the fault's `fails` pattern matches, and nothing else.
//
// Ownership: run.mjs serves these patches and checks the fault's failure.

export const faults = {
  'phone-layout-scaled': {
    about: 'The home stage scales every demo from 720 px, so a demo with a phone layout never gets it',
    fails: /^flight at \d+ px: the frame is 720 px wide, not \d+, the stage width its phone layout needs$/,
  },
  'phone-columns-off': {
    about: 'Flight keeps its two desktop columns at phone width, so Today runs off the frame\'s right edge',
    fails: /^flight at \d+ px: \S+ ends at \d+ px in a \d+ px frame, so the phone layout does not fit$/,
  },
  'stage-unscaled': {
    about: 'The home stage never scales its frame, so a demo composed at 720 px draws past a phone-width stage',
    fails: /^\S+ at \d+ px: the frame draws 720 px wide on a \d+ px stage$/,
  },
  'stage-origin-centered': {
    about: 'The home stage scales its frame about the frame\'s center, so a scaled demo draws off the stage\'s left edge',
    fails: /^\S+ at \d+ px: the frame draws -?\d+ px in from the stage's left and -?\d+ px from its right$/,
  },
  'flight-phone-flag-off': {
    about: 'The catalog stops marking Flight as laid out for a phone, so the stage scales Flight\'s desktop layout down',
    fails: /^flight at \d+ px: the catalog does not mark it as laid out for a phone$/,
  },
  'hidden-frame-focusable': {
    about: 'The home stage hides a loading frame with opacity only, so its controls stay in the tab order',
    fails: /^\S+ at \d+ px: the frame takes focus while it is hidden$/,
  },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/home/homeStageLaw.ts',
    edits: [{ marker: 'narrow && phoneLayout ? width : ', replacement: '', when: when('phone-layout-scaled') }],
  },
  {
    probe: 'home-stage',
    file: 'apps/lab/src/scenes/flight/flight.css',
    edits: [{ marker: 'grid-template-columns: 1fr; gap: 28px;', replacement: 'gap: 28px;', when: when('phone-columns-off') }],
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
    file: 'apps/lab/src/components/sceneCatalog.ts',
    edits: [{ marker: "    instruction: 'Live HTML cards. Drag one, or hold × to crumple it.',\n    phoneLayout: true,\n", replacement: "    instruction: 'Live HTML cards. Drag one, or hold × to crumple it.',\n", when: when('flight-phone-flag-off') }],
  },
]
