// other-browsers faults — how faultRun.mjs judges the gate's deliberate faults.
//
// `typed-om-assumed` restores the box measure of munari 0.8.0, which named
// `CSSUnitValue` in a browser without Typed OM. Only Firefox lacks it, so
// WebKit's cases are the controls. `relay-loses-click` drops the click the
// pointer relay sends into lifted content; the click on the landed page is
// not relayed.

export const faultGate = {
  script: 'instruments/other-browsers/run.mjs',
  faults: {
    'typed-om-assumed': {
      about: 'names CSSUnitValue without Typed OM, which must fail every Surface in Firefox at mount',
      env: { OTHER_BROWSERS_FAULT: 'typed-om-assumed' },
      cases: ['firefox mount', 'firefox gpu'],
      fails: /CSSUnitValue/,
      passes: ['webkit mount', 'webkit lift', 'webkit gpu'],
    },
    'relay-loses-click': {
      about: 'drops the relayed click, which must leave the button in the scene uncounted in both browsers',
      env: { OTHER_BROWSERS_FAULT: 'relay-loses-click' },
      cases: ['firefox click', 'webkit click'],
      fails: /^one click in the scene counted 0 times$/,
      passes: ['firefox lift', 'firefox land', 'webkit lift', 'webkit land'],
    },
  },
}
