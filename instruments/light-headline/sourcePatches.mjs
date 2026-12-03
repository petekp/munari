// Light-headline source patches — the markers the headline probe replaces in the served headline modules.
// sourcePatches.test.ts checks each one against its file.
export const sourcePatches = [
  {
    probe: 'light-headline',
    file: 'apps/lab/src/scenes/light/lightHeadlineTreatments.ts',
    edits: [{
      marker: '  return {\n    render(reduced:boolean)',
      replacement: '  window.__headline={renderer,letters,values,inkCanvas,redraw:wake}\n  return {\n    render(reduced:boolean)',
    }],
  },
  {
    probe: 'light-headline',
    file: 'apps/lab/src/scenes/light/lightHeadlineNodes.ts',
    edits: [
      { marker: 'rippleAge:uniform(1000)}', replacement: 'rippleAge:uniform(1000),testBlack:uniform(0)}' },
      {
        marker: 'encodedOutput(vec4(encoded.mul(alpha),alpha))',
        replacement: 'encodedOutput(vec4(encoded.mul(v.testBlack.oneMinus()).mul(alpha),alpha))',
      },
    ],
  },
]
