// gate:degraded source patches — the served edits that make each deliberate
// fault of the gate's own checks. A run with DEGRADED_FAULT=<name> runs only
// the check the fault breaks, with DEGRADED_RENDERER=1 when the fault's
// `renderer` is true, and passes when that check fails with the failure its
// `fails` pattern matches.
//
// Ownership: run.mjs serves these patches and checks each fault's failure;
// rendererFallback.mjs owns the assertion.

export const faults = {
  'browser-refusal-unread': {
    renderer: true,
    about: "useSurfaceBrowserRefusal ignores every Surface's refusal, so the page never learns its effect cannot draw",
    fails: /the notice did not name the browser's refusal; it showed nothing/,
  },
  'delete-at-press': {
    renderer: false,
    about: "Flight without a renderer deletes a card at the ✕'s press, so a press that slides off the ✕ still deletes",
    fails: /^flight: a press that slid off the ✕ before its release deleted the card/,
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
  {
    probe: 'degraded',
    file: 'apps/lab/src/scenes/flight/Flight.tsx',
    served: true,
    edits: [{ marker: 'commitOnClick(e, () => commitDelete(id))', replacement: 'commitDelete(id)', when: when('delete-at-press') }],
  },
]
