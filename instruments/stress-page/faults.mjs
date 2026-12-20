// stress-page faults — how faultRun.mjs judges the gate's deliberate fault.
//
// STRESS_FAULT=landing-keeps-scene serves /gpu with a landing that never
// hands the page its hold back (sourcePatches.mjs). The handoff-gpu section
// must fail its landing check on both capture engines. The engine section
// runs in the same documents as the control: it mounts no Surface, so the
// fault must not reach it.

export const faultGate = {
  script: 'instruments/stress-page/run.mjs',
  faults: {
    'landing-keeps-scene': {
      about: 'a /gpu landing never hands the page its hold back, which must fail the handoff-gpu landing check',
      env: { STRESS_FAULT: 'landing-keeps-scene', STRESS_ONLY: 'handoff-gpu,engine' },
      cases: ['native:handoff-gpu', 'snapdom:handoff-gpu'],
      fails: /every Surface lands back on the page/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
  },
}
