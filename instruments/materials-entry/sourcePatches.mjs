// materials-entry source patches — the page-look flag every run serves, and the deliberate
// faults the probe must catch. sourcePatches.test.ts checks each marker against its file.
//
// The flag keeps every materials card on the page in a page that sets
// `__materialsEntryPageLook` before it loads; run.mjs records each card's page look there.
//
// `caughtBy` names the rule that must fail each targeted switch. bounce-hides shows in the
// browser as React's duplicate-key error; its hidden content is checked by
// SurfaceReveal.test.tsx, because the bounce's Stage images miss it.
export const faults = {
  'page-hidden-lift': { entry: 'page', visits: ['cold', 'warm'], caughtBy: 'pixels', description: 'a lifting card hides its page copy, so it shows the empty stage in place of its page look until the scene draws it' },
  'page-body-lift': { entry: 'page', visits: ['cold', 'warm'], caughtBy: 'pixels', description: 'the lifting copy keeps the page body, so a finish draws its lit body under the flat page color until the next capture' },
  'reveal-early': { entry: 'together', visits: ['cold', 'warm'], caughtBy: 'pixels', description: 'the section admits before its draws can encode, so its cards show their page look first' },
  'previous-draws': { entry: 'previous', visits: ['cold', 'warm'], caughtBy: 'pixels', description: 'the reveal submission still draws the previous tab beside the new one' },
  'bounce-hides': { entry: 'previous', visits: ['bounce'], caughtBy: 'console', description: 'a switch back before the new tab appears starts a new reveal of the tab on screen, which withholds and hides itself' },
}

const pageLookInScene = '{!(globalThis as any).__materialsEntryPageLook}'

export const sourcePatches = [
  {
    probe: 'materials-entry',
    file: 'apps/lab/src/scenes/gpu-studio/gpuStudioMaterials.tsx',
    edits: [
      { marker: 'canvasId={canvasId} inScene size=', count: 7, replacement: `canvasId={canvasId} inScene=${pageLookInScene} size=` },
      { marker: '            inScene\n            size={[170, 120]}', replacement: `            inScene=${pageLookInScene}\n            size={[170, 120]}` },
    ],
  },
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/surfaceDomHold.ts',
    edits: [{
      marker: '  const hidePage = Boolean(params.exclusive && !params.pageHeld)\n',
      replacement: "  const hidePage = Boolean(params.exclusive && (!params.pageHeld || params.phase === 'lifting'))\n",
      when: ({ fault }) => fault === 'page-hidden-lift',
    }],
  },
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    edits: [{
      marker: 'const standsInForPage = props.exclusive && surface.copy === null && surface.pageHeld && !surface.hold.captureSnapshot',
      replacement: 'const standsInForPage = props.exclusive && surface.copy === null && surface.pageHeld',
      when: ({ fault }) => fault === 'page-body-lift',
    }],
  },
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/surfaceRevealSection.ts',
    edits: [
      {
        marker: "if (released || hasExternalSlot()) return 'released'",
        replacement: "return 'released'",
        when: ({ fault }) => fault === 'reveal-early',
      },
      {
        marker: 'replaced()?.withholdFrom(items, withheld)',
        replacement: 'void replaced',
        when: ({ fault }) => fault === 'previous-draws',
      },
    ],
  },
  {
    probe: 'materials-entry',
    file: 'packages/react/src/gpu/SurfaceReveal.tsx',
    edits: [{
      marker: '  if (onScreen?.key === next.key) return { key: next.key, joined: false, opened: true, previous: null }\n',
      replacement: '',
      when: ({ fault }) => fault === 'bounce-hides',
    }],
  },
]
