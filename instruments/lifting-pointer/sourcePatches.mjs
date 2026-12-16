// lifting-pointer source patches — the marker the gate's Vite plugin removes
// for its press-moves-content fault (faults.mjs). sourcePatches.test.ts checks
// the marker against its file.

export const sourcePatches = [
  {
    probe: 'lifting-pointer',
    file: 'packages/react/src/primitives/Surface.tsx',
    edits: [
      {
        marker: 'if (warm && relocation && pressing()) return',
        replacement: '',
        when: (context) => context.pressMovesContent === true,
      },
    ],
  },
]
