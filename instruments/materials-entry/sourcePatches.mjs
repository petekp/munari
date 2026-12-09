// materials-entry source patches — the deliberate faults the probe must catch, one per entry.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'page-body-lift': { entry: 'page', description: 'the lifting copy keeps the page body, so a finish draws its lit body under the flat page color until the next capture' },
  'reveal-early': { entry: 'together', description: 'the section admits before its draws can encode, so its cards show their page look first' },
  'previous-draws': { entry: 'previous', description: 'the reveal submission still draws the previous tab beside the new one' },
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
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/surfaceRevealSection.ts',
    edits: [
      {
        marker: 'let admitted = released || hasExternalSlot()',
        replacement: 'let admitted = true',
        when: ({ fault }) => fault === 'reveal-early',
      },
      {
        marker: 'if (admitted) replaced()?.withholdFrom(items, withheld)',
        replacement: 'if (admitted) void replaced',
        when: ({ fault }) => fault === 'previous-draws',
      },
    ],
  },
]
