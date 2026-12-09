// materials-entry source patches — the deliberate fault the probe must catch.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'page-body-lift': 'the lifting copy keeps the page body, so a finish draws its lit body under the flat page color until the next capture',
}

export const sourcePatches = [
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    edits: [{
      marker: 'const standsInForPage = props.exclusive && surface.pageHeld && !surface.hold.captureSnapshot',
      replacement: 'const standsInForPage = props.exclusive && surface.pageHeld',
      when: ({ fault }) => fault === 'page-body-lift',
    }],
  },
]
