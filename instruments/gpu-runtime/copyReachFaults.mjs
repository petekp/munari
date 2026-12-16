// Copy reach faults — the served edits that break what a visitor can reach
// in an exclusive ElementSurface's copy (decisions.md #125): the held
// element's text exactly once, in the copy while held and in the element
// after the release (holdReach.mjs), including the note inside a focusable
// region, and no copied control or editable block. Spread into
// sourcePatches.mjs with every other gate:gpu fault.

export const copyReachFaults = {
  'held-copy-unreachable': {
    about: "the hold leaves the copy inert while it hides the element, so the element's text is in no tree selection or find-in-page reaches",
    cases: /^hold (land|detach|loss|transition|focus-rebuild) /,
    fails: /the held form's text was reached \{"selected":0,"found":false\}|the copy rebuilt during the hold reached the form's text \{"selected":0,"found":false\}/,
  },
  'released-copy-reachable': {
    about: 'the release leaves the copy reachable once the element shows again, so a select-all holds its text twice; only a renderer loss keeps the copy after the release, since a landing removes it',
    cases: /^hold loss /,
    fails: /the released form's text was reached \{"selected":2,"found":true\}/,
  },
  'copy-controls-reachable': {
    about: "the copy leaves its controls live, so while the hold makes the copy reachable, Tab focuses the dead copy of the form's field",
    cases: /^hold (land|detach|loss|transition|editable) /,
    fails: /Tab focused the copy's INPUT while the form was held/,
  },
  'copy-region-inert': {
    about: "the copy makes a focusable region inert with the controls, so the note inside the form's tabindex region is in no tree selection or find-in-page reaches while held",
    cases: /^hold (land|detach|loss|transition) /,
    fails: /the held form's text was reached \{"selected":0,"found":false\}/,
  },
  'copy-editable': {
    about: "the copy keeps contenteditable and the page's computed -webkit-user-modify, so while the hold makes the copy reachable, Tab focuses the copy of the form's editable block",
    cases: /^hold editable /,
    fails: /Tab focused the copy's DIV while the form was held/,
  },
  'copy-editable-style': {
    about: "the copy drops contenteditable but keeps the page's computed -webkit-user-modify, so the copy of the form's editable block still takes Tab focus while held",
    cases: /^hold editable /,
    fails: /Tab focused the copy's DIV while the form was held/,
  },
  'rebuilt-copy-held': {
    about: "a copy rebuilt during the hold clones the hold's inert and aria-hidden, so the element's text is in no tree selection or find-in-page reaches",
    cases: /^hold focus-rebuild /,
    fails: /the copy rebuilt during the hold reached the form's text \{"selected":0,"found":false\}/,
  },
}

const when = name => context => context.fault === name

export const copyReachPatches = [
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceResources.ts',
    served: true,
    edits: [
      {
        marker: 'if (standIn) standIn.inert = false;',
        replacement: '',
        when: when('held-copy-unreachable'),
      },
      {
        marker: 'if (state.heldStandIn) state.heldStandIn.inert = true;',
        replacement: '',
        when: when('released-copy-reachable'),
      },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/primitives/elementCopyReach.ts',
    served: true,
    edits: [
      {
        marker: 'const pageOwn = pageHeldAttributes(source);',
        replacement: 'const pageOwn = null;',
        when: when('rebuilt-copy-held'),
      },
      {
        marker: 'if (target.matches(COPY_CONTROLS))',
        replacement: 'if (false)',
        when: when('copy-controls-reachable'),
      },
      {
        marker: 'const COPY_CONTROLS = "a[href], ',
        replacement: 'const COPY_CONTROLS = "[tabindex], a[href], ',
        when: when('copy-region-inert'),
      },
      {
        marker: 'target.removeAttribute("contenteditable");',
        replacement: '',
        when: when('copy-editable'),
      },
      {
        marker: 'const COPY_READ_ONLY = "-webkit-user-modify:read-only!important;";',
        replacement: 'const COPY_READ_ONLY = "";',
        when: (context) => context.fault === 'copy-editable' || context.fault === 'copy-editable-style',
      },
    ],
  },
]
