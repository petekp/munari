// Local-only gates and faults — every `gate:*` script and declared fault that
// no CI workflow runs, each with the reason it stays out.
//
// The law: a gate script or declared fault is in a workflow or in this list,
// never neither and never both (wiring.test.ts). Taking one out of CI means
// adding its entry here with a reason a reader can check.
//
// The fault: on 2026-12-19, 15 gate scripts and 2 lift-cover faults ran in no
// workflow, and nothing recorded why (CI wiring report, 2026-12-19). A gate
// left out by accident looked the same as one left out on purpose.
//
// Ownership: the workflows own what CI runs; instruments/README.md owns what
// each gate checks; this list owns only why a gate or fault is not run.

const UNRECORDED = (added: string): string =>
  `Not in CI since it was added on ${added}, and no reason was recorded. It has never run on the hosted runner, so it joins CI once a timed run there passes.`

const NO_CASES = 'Declares no cases, so gate:fault cannot judge a run of it (faultRun.mjs). It runs by hand, against the cases its `about` names.'

const LAB_FAULT_UNSCHEDULED =
  'Never scheduled since it was declared, and no reason was recorded. A lab-interactions fault run took 0.1 to 0.6 min on the hosted runner (416 runs, 12-16 to 12-20), so these 41 together could add up to 25 min: they need shards, as the tweak panel faults have.'

/** `gate:*` scripts in package.json that no workflow runs, by script name. */
export const localOnlyGates = {
  'gate:plume': 'Its pixel and timing thresholds were measured on a hardware GPU, so it runs there; plume.yml runs gate:plume-flow on both renderer backends instead.',
  'gate:demo-controls': 'PR #378 landed its fixes without a CI job (2026-12-20). The accessibility launch work adds the job with both faults. Its one CI run so far took 18.1 min (PR #378, 2026-12-19), longer than any other browser gate.',
  'gate:stress-page': 'PR #388 adds it to browser-gates with its three faults. Its first run there (2026-12-20) failed the glass, mapping and snapDOM element-surface sections, and finish-version-bump went uncaught, so it waits on those.',
  'gate:logo-first-press': UNRECORDED('2026-12-08'),
  'gate:glass-effects': UNRECORDED('2026-09-14'),
  'gate:capture-engines': UNRECORDED('2026-09-11'),
  'gate:native-pointer': UNRECORDED('2026-09-04'),
  'gate:marble-hand': UNRECORDED('2026-08-30'),
  'gate:crystal-pointer': UNRECORDED('2026-08-26'),
  'gate:gallery-pointer': UNRECORDED('2026-08-25'),
  'gate:chrome-over-canvas': UNRECORDED('2026-08-24'),
  'gate:refraction-arriving': UNRECORDED('2026-08-22'),
  'gate:fisheye-pointer': UNRECORDED('2026-08-20'),
  'gate:slider-drag': UNRECORDED('2026-08-20'),
  'gate:genie-film-context': UNRECORDED('2026-08-18'),
  'gate:genie-film': UNRECORDED('2026-08-09'),
} satisfies Readonly<Record<string, string>>

/**
 * Declared faults that no workflow runs, as `<gate> <fault>`: the gates of
 * faultGates.mjs, and `lift-cover <fault>` for lift-cover/faults.mjs.
 * gate:gpu's faults and the tweak panel's are absent: their shard runners
 * run every one they declare.
 */
export const localOnlyFaults = {
  'frame-pacing unobserved': 'Never scheduled since it was declared, and no reason was recorded. three-in-flight, the other frame-pacing fault, runs in genie-duplicate.',
  'finish-body empty-recording': NO_CASES,
  'finish-body missing-first': NO_CASES,
  'finish-body no-lift': NO_CASES,
  'finish-body no-body-change': NO_CASES,
  'finish-body no-device-loss': NO_CASES,
  'finish-body loss-unannounced': NO_CASES,
  'consumer unrelated-failure': NO_CASES,
  'consumer missing-gen': NO_CASES,
  'demo-controls small-grip': 'gate:demo-controls is local-only (above); its CI job will schedule this fault.',
  'demo-controls untabbable': 'gate:demo-controls is local-only (above); its CI job will schedule this fault.',
  'stress-page landing-keeps-scene': 'gate:stress-page is local-only (above); PR #388 schedules this fault with it.',
  'stress-page extra-attributes-replace-plane': 'gate:stress-page is local-only (above); PR #388 schedules this fault with it.',
  'stress-page finish-version-bump': 'gate:stress-page is local-only (above); PR #388 schedules this fault with it.',
  'stress-page unset-attribute-draws': 'gate:stress-page is local-only (above); PR #388 schedules this fault with it.',
  'stress-page short-attribute-draws': 'gate:stress-page is local-only (above); PR #388 schedules this fault with it.',
  'gpu-pad-transitions drop-frame': NO_CASES,
  'gpu-pad-transitions static-reach': NO_CASES,
  'gpu-pad-transitions shrink-hold': NO_CASES,
  'gpu-pad-transitions overshoot': NO_CASES,
  'gpu-pad-transitions custom': NO_CASES,
  'gpu-pad-transitions shadow-weight': NO_CASES,
  'gpu-pad-transitions focus-noop': NO_CASES,
  'gpu-pad-transitions hover-focus-green': NO_CASES,
  'lifting-pointer press-moves-content': 'Never scheduled since it was declared, and no reason was recorded. gate:lifting-pointer itself runs in browser-gates.',
  'lift-cover landed-before-lift': 'CI already shows its case: late-video-glass-unseen and reveal-video-glass-unseen, both in lift-cover jobs, must show landed-before-lift too (alsoShows in faults.mjs).',
  'lift-cover held-on-page': 'CI already shows its case: late-video-glass-unseen, reveal-video-glass-unseen and failed-finish-video-glass-holds, all in lift-cover jobs, must show held-on-page (caseId in faults.mjs).',
  ...Object.fromEntries(
    [
      'surface-capture-off',
      'flat-stack',
      'move-opens-early',
      'second-move-reopens',
      'move-steals-focus',
      'move-ignores-crumple',
      'refusal-ignored',
      'claim-drops-burst',
      'settle-keeps-focus',
      'flick-aims-slot',
      'late-release-slows',
      'phone-two-columns',
      'phone-drops-in-queue',
      'touch-drags-anywhere',
      'airborne-board-pans',
      'move-closes-on-touch',
      'move-closes-on-scroll',
      'card-refuses-pan',
      'touch-del-hidden',
      'touch-del-small',
      'touch-del-over-title',
      'undo-loses-place',
      'restore-stays-empty',
      'edge-scroll-off',
      'edge-scroll-stale',
      'slide-off-deletes',
      'relay-click-deletes',
      'crush-ignores-drag',
      'escape-misses-move-panel',
      'refused-press-kept',
      'crumple-keeps-press-origin',
      'touch-targets-off',
      'touch-targets-over-neighbours',
      'style-header-unwrapped',
      'narrow-header-wordmark-full',
      'tweaks-drops-focus',
      'bar-wordmark-starts-awake',
      'contents-rows-close',
      'surface-touch-action-ignored',
      'surface-touch-blocks-scroll',
      'rest-keeps-drawing',
    ].map((fault) => [`lab-interactions ${fault}`, LAB_FAULT_UNSCHEDULED]),
  ),
} satisfies Readonly<Record<string, string>>
