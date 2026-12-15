// consumer-smoke faults — the deliberate faults gate:consumer must fail on,
// named by CONSUMER_SMOKE_FAULT, and how faultRun.mjs judges the one CI runs.
//
// `root-renderer-init` runs in CI because it is the only fault that reaches
// S4's browser run, the root binding's lift and return in Chrome. The library
// catches the throw and reports that the canvas could not start, so the button
// never presents in the scene; the fault's own text is only that error's
// cause and never prints.

export const faultGate = {
  script: 'instruments/consumer-smoke/run.mjs',
  faults: {
    'unrelated-failure': { about: 'compiles a missing file in place of each negative fixture' },
    'missing-gen': { about: "deletes the wave manifest's .gen.ts in place of drifting it" },
    'root-renderer-init': {
      about: 'makes the packed root SurfaceCanvas throw in renderer.init() in the S4 install, after its build and server rendering',
      env: { CONSUMER_SMOKE_FAULT: 'root-renderer-init' },
      cases: ['S4 browser'],
      passes: ['pack', 'S1 to S3 install', 'strict /gpu types', 'strict nested install', 'S4 install', 'server rendering', 'S5 install', 'S1 enhanced', 'S1 hydration', 'S1 degraded'],
      fails: /^S4: the button did not present in the scene \(presentation page\); errors: (?:(?:console\.error|pageerror): [\w$]+: \[munari\] SurfaceCanvas could not start WebGPU or its WebGL 2 fallback(?:; |$))+$/,
    },
  },
}
