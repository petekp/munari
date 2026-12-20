// stress-page faults — how faultRun.mjs judges the gate's deliberate fault.
//
// STRESS_FAULT=landing-keeps-scene serves /gpu with a landing that never
// hands the page its hold back (sourcePatches.mjs). The handoff-gpu section
// must fail its landing check on both capture engines. The engine section
// runs in the same documents as the control: it mounts no Surface, so the
// fault must not reach it.
//
// STRESS_FAULT=extra-attributes-replace-plane serves /gpu with a draw that
// binds a plane's extra attributes over position and uv when its material
// declares none. The materials storm gives every cell fisheyeLens before its
// finishes, so the materials-gpu section must fail on both engines once its
// finish cells draw nothing.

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
    'extra-attributes-replace-plane': {
      about: 'a /gpu draw binds extra attributes its material does not declare over position and uv, which must fail the materials-gpu finish checks',
      env: { STRESS_FAULT: 'extra-attributes-replace-plane', STRESS_ONLY: 'materials-gpu,engine' },
      cases: ['native:materials-gpu', 'snapdom:materials-gpu'],
      fails: /every finish preset draws pixels that differ from the unlit draw|dimming the key light changes a lit finish/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
  },
}
