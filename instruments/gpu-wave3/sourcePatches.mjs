// gate:gpu-wave3 source patches — the served edits that make each deliberate
// fault of the gate's own checks. A run with GPU_WAVE3_FAULT=<name> runs only
// the fault's `step` and passes when that step fails with the failure its
// `fails` pattern matches: a step that fails for another reason, such as a
// setup step, is not evidence that the check caught the fault.
//
// The fault behind copy-selectable (gate:gpu-wave3, M2, headless Chrome,
// 2026-12-15): with the ElementSurface's copy not inert, a select-all over
// the lifted Selection scene held its first paragraph 2 times.
//
// Ownership: run.mjs serves these patches and checks each fault's failure;
// the step's own module owns the assertion.

export const faults = {
  'copy-selectable': {
    about: "a non-exclusive ElementSurface's copy is not inert, so a select-all while the Surface is lifted holds the element's text twice",
    step: 'selection',
    fails: /Select-all must hold the prose once; it holds the first paragraph 2 times/,
  },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'gpu-wave3',
    file: 'packages/react/src/gpu/elementSurfaceCopy.ts',
    served: true,
    edits: [
      {
        marker: 'wrapper.inert = true;',
        replacement: '',
        when: when('copy-selectable'),
      },
    ],
  },
]
