// GPU pad source patches — the edits probe:gpu-pad-transitions makes for its
// deliberate faults.
//
//   static-reach  pads a card for its chrome's current reach only, not for the
//                 keyframes of the transition running on it (decisions.md #97)

export const sourcePatches = [
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/core/src/chrome/surfaceChrome.ts',
    edits: [{
      marker: 'outset = Math.max(outset, shadowReach(layers), animatedReach(el, style))',
      replacement: 'outset = Math.max(outset, shadowReach(layers))',
      when: context => context.fault === 'static-reach',
    }],
  },
]
