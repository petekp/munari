// demo-controls source patches — the deliberate faults of gate:demo-controls.
// sourcePatches.test.ts checks each marker against its file.
//
// FAULT=small-grip drops the widened hit area of Genie's minimize lamp, leaving
// the 13 x 13 px it draws. The gate must report the lamp under 24 px.
//
// FAULT=grip-23 narrows the lamp's widened hit area to 23 x 25 px. The gate
// must report the lamp one pixel short.
//
// FAULT=handle-20 shrinks the Knobs carry handle's widened hit area to 20 px
// tall. The gate must report the handle under 24. It runs in the desktop
// window, because a phone's panel has no handle.
//
// FAULT=untabbable takes Tear planner's Tear off button out of the Tab order.
// The gate must report that Tab never reaches it.
//
// FAULT=opening-never-lands keeps the Knobs panel from ever taking the
// pointer. The gate must report that the panel's mesh accepted no raycast. A
// gate that does not wait for the mesh reports each control as unreachable.
//
// FAULT=unmarked-source leaves the /gpu Surface's source root without
// `data-munari-source-host`. On snapDOM the gate then takes Tear planner's
// parked sheet for page content, points at it off-screen, and must report that
// the pointer misses its controls. On html-in-canvas the parked canvas rides
// over the scene, so the sheet is still reachable there.
export const faults = {
  'small-grip': { about: "Genie's minimize lamp takes presses only across the 13 x 13 px it draws" },
  'grip-23': { about: "Genie's minimize lamp takes presses across 23 x 25 px" },
  'handle-20': { about: 'the Knobs carry handle takes presses across 20 px of height' },
  untabbable: { about: "Tear planner's Tear off button has tabIndex -1" },
  'opening-never-lands': { about: 'the Knobs panel never takes the pointer' },
  'unmarked-source': { about: "the /gpu Surface's source root carries no data-munari-source-host" },
}

export const sourcePatches = [
  {
    probe: 'demo-controls',
    file: 'apps/lab/src/scenes/genie/genieLamp.css',
    edits: [{
      marker: "  content: '';\n  position: absolute;\n  inset: -7px;\n}",
      replacement: "  display: none;\n  content: '';\n  position: absolute;\n  inset: -7px;\n}",
      when: ({ fault }) => fault === 'small-grip',
    }, {
      marker: '  inset: -7px;\n}',
      replacement: '  inset: -7px -6px;\n}',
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
    file: 'apps/lab/src/scenes/knobs/Knobs.tsx',
    edits: [{
      marker: 'name="knobs-panel-surface" placement="manual"',
      replacement: 'name="knobs-panel-surface" pointerEvents="none" placement="manual"',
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
