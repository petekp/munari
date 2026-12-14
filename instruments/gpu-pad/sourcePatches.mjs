// GPU pad source patches — the edits probe:gpu-pad-transitions makes for its
// deliberate faults.
//
//   static-reach  pads a card for its chrome's current reach only, not for the
//                 keyframes of the transition running on it (decisions.md #97)
//   shadow-weight  subtracts only half of a lifted card's CSS shadow, so the
//                 shadow shows at half weight (decisions.md #103)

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
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/react/src/gpu/surfaceShadowApart.ts',
    edits: [{
      marker: 'let c = max(p - (1.0 - apart.weight) * shadow, vec4f(0.0));',
      replacement: 'let c = max(p - (0.5 - apart.weight) * shadow, vec4f(0.0));',
      when: context => context.fault === 'shadow-weight',
    }],
  },
]
