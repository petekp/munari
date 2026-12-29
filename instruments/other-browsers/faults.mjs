// other-browsers faults — how faultRun.mjs judges the gate's deliberate faults.
//
// `typed-om-assumed` restores the box measure of munari 0.8.0, which named
// `CSSUnitValue` in a browser without Typed OM. Only the Firefox run without
// Typed OM lacks it, so the other two runs are the controls. `relay-loses-click` drops the click the
// pointer relay sends into lifted content; the click on the landed page is
// not relayed. `viewbox-crops-field` restores the crop WebKit ignores for
// positioned HTML; Firefox applies it, so its two runs are the controls.

export const faultGate = {
  script: 'instruments/other-browsers/run.mjs',
  faults: {
    'typed-om-assumed': {
      about: 'names CSSUnitValue without Typed OM, which must fail the Surface of both entries at mount, and the capture of an isolated field, in Firefox without Typed OM',
      env: { OTHER_BROWSERS_FAULT: 'typed-om-assumed' },
      cases: ['firefox without Typed OM mount', 'firefox without Typed OM gpu', 'firefox without Typed OM isolated field'],
      fails: /CSSUnitValue/,
      passes: ['firefox mount', 'firefox lift', 'firefox gpu', 'firefox isolated field', 'webkit mount', 'webkit lift', 'webkit gpu', 'webkit isolated field'],
    },
    'relay-loses-click': {
      about: 'drops the relayed click, which must leave the button in the scene uncounted in every run',
      env: { OTHER_BROWSERS_FAULT: 'relay-loses-click' },
      cases: ['firefox click', 'firefox without Typed OM click', 'webkit click'],
      fails: /^one click in the scene counted 0 times$/,
      passes: ['firefox lift', 'firefox land', 'firefox without Typed OM lift', 'firefox without Typed OM land', 'webkit lift', 'webkit land'],
    },
    'viewbox-crops-field': {
      about: 'crops an isolated field by the offset of the SVG viewBox, which must draw the wrong part of the card over it in WebKit',
      env: { OTHER_BROWSERS_FAULT: 'viewbox-crops-field' },
      cases: ['webkit isolated field'],
      fails: /^typing one letter: \d+ px differ from a full capture, by up to \d+ levels$/,
      passes: ['firefox isolated field', 'firefox without Typed OM isolated field', 'webkit lift', 'webkit type', 'webkit land'],
    },
  },
}
