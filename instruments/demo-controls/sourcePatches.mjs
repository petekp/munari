// demo-controls source patches — the deliberate faults of gate:demo-controls.
// sourcePatches.test.ts checks each marker against its file.
//
// FAULT=small-grip drops the Review notes grip's widened hit area, leaving the
// 12 x 8 px it draws. The gate must report the grip under 24 px.
//
// FAULT=grip-23 narrows the grip's widened hit area by 1 px, to 23 x 25. The
// gate must report the grip one pixel short. A gate that reads a stale target
// after a jump passes this fault.
//
// FAULT=handle-20 shrinks the Knobs carry handle's widened hit area to 20 px
// tall, for a mouse and for a finger. The gate must report the handle under
// 24. It runs on the phone, the cheaper of the two Knobs cases on CI's
// software renderer.
//
// FAULT=untabbable takes Tear planner's Tear off button out of the Tab order.
// The gate must report that Tab never reaches it.
//
// FAULT=opening-never-lands keeps Review notes' two pinned notes in the
// thread, so its opening never finishes. The gate must report first that the
// opening was not shown. A gate that does not wait for the opening reports
// only the missing Turn to note placeholder.
//
// FAULT=unmarked-source leaves the /gpu Surface's source root without
// `data-munari-source-host`. On snapDOM the gate then takes Tear planner's
// parked sheet for page content, points at it off-screen, and must report that
// the pointer misses its controls. On html-in-canvas the parked canvas rides
// over the scene, so the sheet is still reachable there.
export const faults = {
  'small-grip': { about: "the Review notes grip takes presses only across the 12 x 8 px it draws" },
  'grip-23': { about: 'the Review notes grip takes presses across 23 x 25 px' },
  'handle-20': { about: 'the Knobs carry handle takes presses across 20 px of height' },
  untabbable: { about: "Tear planner's Tear off button has tabIndex -1" },
  'opening-never-lands': { about: "Review notes' pinned notes never leave the thread for the teapot" },
  'unmarked-source': { about: "the /gpu Surface's source root carries no data-munari-source-host" },
}

export const sourcePatches = [
  {
    probe: 'demo-controls',
    file: 'apps/lab/src/scenes/review-notes/reviewNotes.css',
    edits: [{
      marker: '.rn-grip::before {\n  content: \'\';\n',
      replacement: '.rn-grip::before {\n  display: none;\n  content: \'\';\n',
      when: ({ fault }) => fault === 'small-grip',
    }, {
      marker: '  inset: -9px -7px -8px;\n}',
      replacement: '  inset: -9px -5px -8px -6px;\n}',
      when: ({ fault }) => fault === 'grip-23',
    }],
  },
  {
    probe: 'demo-controls',
    file: 'apps/lab/src/scenes/knobs/knobsHandle.css',
    edits: [{
      marker: '  inset: -6px 0 -3px;\n}',
      replacement: '  inset: -1px 0 -1px;\n}',
      when: ({ fault }) => fault === 'handle-20',
    }, {
      marker: '    inset: -12px 0 -14px;\n',
      replacement: '    inset: -1px 0 -1px;\n',
      when: ({ fault }) => fault === 'handle-20',
    }],
  },
  {
    probe: 'demo-controls',
    file: 'apps/lab/src/scenes/tear-planner/TearPlannerReadout.tsx',
    edits: [{
      marker: '<button type="button" className="tp-tear" ',
      replacement: '<button type="button" className="tp-tear" tabIndex={-1} ',
      when: ({ fault }) => fault === 'untabbable',
    }],
  },
  {
    probe: 'demo-controls',
    file: 'apps/lab/src/scenes/review-notes/ReviewNotesNoteMesh.tsx',
    edits: [{
      marker: "if (note.phase === 'page' && scene && note.pinAt && note.t > note.delay) {",
      replacement: "if (note.phase === 'page' && scene && note.pinAt && note.t > note.delay && false) {",
      when: ({ fault }) => fault === 'opening-never-lands',
    }],
  },
  {
    probe: 'demo-controls',
    file: 'packages/react/src/gpu/surfaceDom.ts',
    edits: [{
      marker: 'return markSourceRoot(makeCaptureRoot())',
      replacement: 'return makeCaptureRoot()',
      when: ({ fault }) => fault === 'unmarked-source',
    }],
  },
]
