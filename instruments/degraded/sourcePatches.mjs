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
  'edge-scroll-off': {
    renderer: false,
    about: 'Flight without a renderer does not scroll the board under a card carried to its bottom edge',
    fails: /^flight: a carry held at the bottom edge for 1\.2 s scrolled the board 0 px/,
  },
  'edge-scroll-unbounded': {
    renderer: false,
    about: 'Flight without a renderer scrolls on past the last slot under a carry at the bottom edge, into the overflow the carried card\'s transform adds',
    fails: /^flight: a carry held at the bottom edge scrolled the board to \d+ px, past the board's end/,
  },
  'edge-scroll-carry-lags': {
    renderer: false,
    about: 'Flight without a renderer scrolls the board under a carry at its edge and moves the card to the slot under the hand, but leaves the carried card behind the hand',
    fails: /^flight: the board scrolled under a carry at the bottom edge, but c1 drifted -?\d+ px from under the still hand/,
  },
  'edge-scroll-stale': {
    renderer: false,
    about: 'Flight without a renderer scrolls the board under a carry at its edge, but the card keeps its old slot until the hand moves',
    fails: /^flight: the board scrolled \d+ px under a carry at the bottom edge, but c1 kept its place \d in Queue/,
  },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'degraded',
    file: 'packages/react/src/primitives/surface/browserRefusal.ts',
    served: true,
    edits: [{ marker: 'const code = read();', replacement: 'const code = null;', when: when('browser-refusal-unread') }],
  },
  {
    probe: 'degraded',
    file: 'apps/lab/src/scenes/flight/Flight.tsx',
    served: true,
    edits: [{ marker: 'commitOnClick(e, () => commitDelete(id))', replacement: 'commitDelete(id)', when: when('delete-at-press') }],
  },
  {
    probe: 'degraded',
    file: 'apps/lab/src/scenes/flight/flightEdgeScroll.ts',
    served: true,
    edits: [
      { marker: 'if (e.isTrusted && !raf) raf = requestAnimationFrame(frame)', replacement: 'void 0', when: when('edge-scroll-off') },
      { marker: 'reaim(h)', replacement: 'void h', when: when('edge-scroll-stale') },
      { marker: 'placeCarried(c, c.el)', replacement: 'void c', when: when('edge-scroll-carry-lags') },
      { marker: 'before >= limit', replacement: 'before >= Infinity', when: when('edge-scroll-unbounded') },
      { marker: 'Math.max(before, limit)', replacement: 'Infinity', when: when('edge-scroll-unbounded') },
    ],
  },
]
