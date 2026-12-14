// GPU pad source patches — the edits probe:gpu-pad-transitions makes for its
// deliberate faults.
//
//   static-reach  pads a card for its chrome's current reach only, not for the
//                 animations running on it (decisions.md #97)
//   shrink-hold   holds a shrinking pad's paint for one captured at the
//                 smaller pad, as a growing pad's is held
//   overshoot     reads an effect's easing as reaching no further than its
//                 keyframes
//   custom        samples no animation of a custom property
//   shadow-weight  subtracts only half of a lifted card's CSS shadow, so the
//                 shadow shows at half weight (decisions.md #103)

export const sourcePatches = [
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/react/src/gpu/surfacePadHold.ts',
    edits: [{
      marker: 'const shrinks = pad < (storePads.get(source) ?? 0)',
      replacement: 'const shrinks = false',
      when: context => context.fault === 'shrink-hold',
    }],
  },
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/react/src/primitives/surface/surfaceSourcePad.ts',
    edits: [{
      marker: '    if (pad < storePad && uploaded()) {',
      replacement: '    if (pad < 0) {',
      when: context => context.fault === 'shrink-hold',
    }, {
      marker: 'if (uploaded() && pad > storePad) capture',
      replacement: 'if (uploaded() && pad !== storePad) capture',
      when: context => context.fault === 'shrink-hold',
    }],
  },
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/core/src/chrome/surfaceChrome.ts',
    edits: [{
      marker: 'outset = Math.max(outset, animated.reach, animated.moving ? previous?.outset ?? 0 : 0)',
      replacement: 'outset = Math.max(outset, animated.moving ? previous?.outset ?? 0 : 0)',
      when: context => context.fault === 'static-reach',
    }],
  },
  {
    probe: 'gpu-pad-transitions',
    file: 'packages/core/src/chrome/animationReach.ts',
    edits: [{
      marker: 'const overall = easingRange(effectEasing)\n  const stopsOf',
      replacement: 'const overall = { low: 0, high: 1 }\n  const stopsOf',
      when: context => context.fault === 'overshoot',
    }, {
      marker: 'const reads = sample(animation, frames, chain)',
      replacement: 'const reads: (SampledInk | undefined)[] = []',
      when: context => context.fault === 'custom',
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
