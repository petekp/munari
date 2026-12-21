// payload faults — the deliberate faults gate:payload must fail on, and how
// faultRun.mjs judges each run of them.
//
// Each fault builds the library with the video draw code loaded statically
// (sourcePatches.mjs), in a temporary worktree of HEAD (withFault.mjs). In
// CI at 2cfe050f (2026-12-20), that grew the loaded size of dynamicDriver by
// 993 B and of dynamicVideo by 994 B.
// It commits that change there with the fault's growth lines, and runs the
// gate against a base whose sizes are the clean build's.
//
// video-static has no growth line, and its base is a new commit with HEAD's
// tree, so no CI run saved its sizes: the gate must build that base itself
// and fail both sizes on growth.
//
// video-static-wrong-lines accepts the growth with a line that misspells
// dynamicDriver and with a line that accepts 700 B for dynamicVideo, over the
// 512 B allowance and under the measured growth. Both sizes must fail on
// growth, and the misspelled line must fail too. Its base is HEAD, so in CI
// it reads the sizes this job saved for HEAD a step earlier.
//
// video-static-over-ceiling accepts each growth with a matching line, and
// sets the dynamicDriver loaded ceiling 1 B under that size's measurement.
// That size must fail on its ceiling alone, and dynamicVideo loaded, whose
// growth its line accepts, must pass.

const growthFailure = (allowed) => new RegExp(`^dynamic(?:Driver|Video) loaded grew \\d+ B over the base, more than the ${allowed} B allowed$`)

export const faultSetups = {
  'video-static': { freshBase: true, growthLines: [], ceilingUnderMeasured: null },
  'video-static-wrong-lines': {
    freshBase: false,
    growthLines: ['payload-growth: dynamicDrivr loaded +1000', 'payload-growth: dynamicVideo loaded +700'],
    ceilingUnderMeasured: null,
  },
  'video-static-over-ceiling': {
    freshBase: false,
    growthLines: ['payload-growth: dynamicDriver loaded +1500', 'payload-growth: dynamicVideo loaded +1500'],
    ceilingUnderMeasured: { entry: 'dynamicDriver', load: 'loaded' },
  },
}

export const faultGate = {
  script: 'instruments/payload/withFault.mjs',
  faults: {
    'video-static': {
      about: 'the video draw code loads statically, with no growth line, against a base no CI run saved',
      env: { PAYLOAD_FAULT: 'video-static' },
      cases: ['dynamicDriver loaded', 'dynamicVideo loaded'],
      fails: growthFailure(512),
      passes: ['base built in this run', 'growth lines', 'dynamicDriver deferred', 'dynamicVideo deferred'],
    },
    'video-static-wrong-lines': {
      about: 'the video draw code loads statically, with a growth line naming no entry and one accepting 700 B',
      env: { PAYLOAD_FAULT: 'video-static-wrong-lines' },
      cases: ['growth lines', 'dynamicDriver loaded', 'dynamicVideo loaded'],
      fails: new RegExp(`^"payload-growth: dynamicDrivr loaded \\+1000" names dynamicDrivr, which is no payload entry$|${growthFailure('(?:512|700)').source}`),
      passes: ['dynamicDriver deferred', 'dynamicVideo deferred'],
    },
    'video-static-over-ceiling': {
      about: 'the video draw code loads statically, with matching growth lines and the dynamicDriver loaded ceiling 1 B under its size',
      env: { PAYLOAD_FAULT: 'video-static-over-ceiling' },
      cases: ['dynamicDriver loaded'],
      fails: /^dynamicDriver loaded measures \d+ B, over its ceiling of \d+ B$/,
      passes: ['dynamicVideo loaded', 'growth lines'],
    },
  },
}
