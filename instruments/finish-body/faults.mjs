// finish-body faults — the deliberate faults probe:finish-body must fail on,
// named by FINISH_BODY_FAULT, and how faultRun.mjs judges the one CI runs.
//
// `missing-last` runs in CI: on Linux the probe records with BeginFrame
// control, which macOS refuses, so a CI run is the only place the BeginFrame
// recorder's refusal of a recording missing its last page frames is seen. Its
// row faults all hit one coverage check, and `empty-recording` leaves no
// image, which a count alone refuses. The recorder is picked by platform, not
// engine, so one engine shows it. Each case but the control fails, and the
// clicks page and the control must pass. A case must show at least one
// attempt whose recording was complete and was refused once the fault dropped
// its last rows; a recording already incomplete names that in its refusal
// (run.mjs). Each faulted case makes three attempts, so on one engine the
// run makes 16 recordings where a clean run whose first attempts verify
// makes 6.

export const faultGate = {
  script: 'instruments/finish-body/run.mjs',
  faults: {
    'empty-recording': { about: 'judges no image of each case but the control' },
    'missing-first': { about: "judges only the second half of each case's images but the control's" },
    'missing-last': {
      about: "judges only the first half of each case's images but the control's",
      env: { FINISH_BODY_FAULT: 'missing-last', FINISH_BODY_ENGINES: 'auto' },
      cases: [
        'auto · the page takes over',
        'auto · a lift',
        'auto · a field focused on the page, then lifted',
        'auto · a body color change in the scene',
        'auto · a return, then renderer loss',
      ],
      fails: /^no verified recording in 3 attempts: (.*; )?attempt \d: Screencast does not show page frames \d+ and \d+(;|$)/,
      passes: ['auto · control: ground over the band for one page frame', 'auto · clicks through the scene'],
    },
    'no-lift': { about: 'focuses the field but never lifts it' },
    'no-body-change': { about: 'sets the body color it already has' },
    'no-device-loss': { about: 'loses no renderer in the loss case' },
    'loss-unannounced': { about: 'destroys each device without resolving its lost promise, so the renderer never learns of the loss and never recovers' },
  },
}
