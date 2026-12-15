// gpu-pad-transitions faults — the deliberate faults probe:gpu-pad-transitions
// must fail on, named by GPT_FAULT, and how faultRun.mjs judges the one CI runs.
//
// `reverse-still` runs in CI on snapDOM only. On the native engine the every-
// frame motion check (transitionVerdicts.mjs) also fails a slide that never
// moves, so a native case would still fail with the reversed-slide check
// removed. On snapDOM only that check catches it.

export const faultGate = {
  script: 'instruments/gpu-pad/transitions.mjs',
  faults: {
    'drop-frame': { about: 'records no image of one page frame, which must fail the probe' },
    'static-reach': { about: "pads for the shadow's current value only, not its transition's keyframes, which must fail slide-live and slide-root-live" },
    'shrink-hold': { about: "holds a shrinking pad's paint as a growing pad's is held, which must fail reverse-live and reverse-root-live" },
    overshoot: { about: 'reads no easing past the keyframes, which must fail overshoot-live' },
    custom: { about: 'samples no animation of a custom property, which must fail custom-live' },
    'shadow-weight': { about: "subtracts only half of a lifted card's CSS shadow, which must fail hover and hover-first" },
    'focus-noop': { about: 'makes no change in the focus case, which must fail focus' },
    'hover-focus-green': { about: 'turns the outline green in place of the focus red in the hover-focus case, which must fail hover-focus on the red alone' },
    'reverse-still': {
      about: 'turns the reverse cases back in the task that starts them, so the shadow never leaves 8 px, which must fail reverse-live and reverse-root-live on both engines',
      env: { GPT_FAULT: 'reverse-still', GPT_ONLY: '^reverse-(root-)?live/snapdom$' },
      cases: ['reverse-live/snapdom', 'reverse-root-live/snapdom'],
      fails: /^no frame shows the shadow and the bar out past 8 px, so the reversed slide drew no motion$/,
    },
  },
}
