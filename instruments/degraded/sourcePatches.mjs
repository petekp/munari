// gate:degraded source patches — the served edits that make each deliberate
// fault of the gate's own checks. A run with DEGRADED_FAULT=<name> and
// DEGRADED_RENDERER=1 runs only the check the fault breaks and passes when
// that check fails with the failure its `fails` pattern matches.
//
// Ownership: run.mjs serves these patches and checks each fault's failure;
// rendererFallback.mjs owns the assertion.

export const faults = {
  'browser-refusal-unread': {
    about: "useSurfaceBrowserRefusal ignores every Surface's refusal, so the page never learns its effect cannot draw",
    fails: /the notice did not name the browser's refusal; it showed nothing/,
  },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'degraded',
    file: 'packages/react/src/gpu/browserRefusal.ts',
    served: true,
    edits: [{ marker: 'const code = read();', replacement: 'const code = null;', when: when('browser-refusal-unread') }],
  },
]
