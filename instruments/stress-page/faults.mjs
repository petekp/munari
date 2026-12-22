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
//
// STRESS_FAULT=finish-version-bump makes a finish change move the version of
// the material it replaces as well (sourcePatches.mjs). The materials-three
// section must fail its material-change check on both engines; the engine
// section is the control again.
//
// STRESS_FAULT=unset-attribute-draws serves /gpu with a draw that goes ahead
// when its material declares an extra attribute the scene never set. The
// withheld-attributes cell's draw then fails validation, which voids the
// whole frame's commands, so the materials-gpu section must fail on both
// engines.
//
// STRESS_FAULT=short-attribute-draws serves /gpu with a draw that checks only
// that each extra attribute is set, not its length. The short-attributes
// cell then draws, reading past its buffers with no validation error, so
// the materials-gpu section must fail its short-attributes check on both
// engines.
//
// STRESS_FAULT=three-loss-before-page makes a three.js canvas call
// `onRendererLost` before its Surfaces return to the page. The
// device-loss-three section must fail its loss-order check on both engines.
//
// STRESS_FAULT=frame-left-undrawn makes a /gpu canvas let one animation frame
// pass before each draw, though the GPU has caught up. The motion section
// must fail its /gpu rest clock check on both engines: only a frame held for
// the GPU is excused.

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
      fails: /every finish preset draws pixels that differ from the unlit draw|dimming the key light changes every key-lit finish/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
    'unset-attribute-draws': {
      about: 'a /gpu draw whose material reads an extra attribute the scene never set draws anyway, which must fail materials-gpu',
      env: { STRESS_FAULT: 'unset-attribute-draws', STRESS_ONLY: 'materials-gpu,engine' },
      cases: ['native:materials-gpu', 'snapdom:materials-gpu'],
      fails: /every Surface draws unlit before any material is assigned|a manifest whose vertex attributes were never set keeps its page, draws nothing and refuses|the device reports no error through the whole run/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
    'short-attribute-draws': {
      about: 'a /gpu draw whose material reads an extra attribute set one vertex short draws anyway, which must fail materials-gpu',
      env: { STRESS_FAULT: 'short-attribute-draws', STRESS_ONLY: 'materials-gpu,engine' },
      cases: ['native:materials-gpu', 'snapdom:materials-gpu'],
      fails: /a manifest whose vertex attributes are one vertex short keeps its page, draws nothing and refuses/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
    'finish-version-bump': {
      about: 'a finish change moves the version of the material it replaces, which must fail the materials-three material-change check',
      env: { STRESS_FAULT: 'finish-version-bump', STRESS_ONLY: 'materials-three,engine' },
      cases: ['native:materials-three', 'snapdom:materials-three'],
      fails: /a calm change changes each mesh's material once/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
    'three-loss-before-page': {
      about: 'a three.js canvas calls onRendererLost before its Surfaces return to the page, which must fail the device-loss-three loss-order check',
      env: { STRESS_FAULT: 'three-loss-before-page', STRESS_ONLY: 'device-loss-three,engine' },
      cases: ['native:device-loss-three', 'snapdom:device-loss-three'],
      fails: /every Surface is back on the page when the renderer is lost/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
    'frame-left-undrawn': {
      about: 'a /gpu canvas lets a frame pass before each draw though the GPU has caught up, which must fail the motion rest clock check',
      env: { STRESS_FAULT: 'frame-left-undrawn', STRESS_ONLY: 'motion,engine' },
      cases: ['native:motion', 'snapdom:motion'],
      fails: /the \/gpu rest clock holds a work claim only while active/,
      passes: ['native:engine', 'snapdom:engine', 'native:page errors', 'snapdom:page errors'],
    },
  },
}
