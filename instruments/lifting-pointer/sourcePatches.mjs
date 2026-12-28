// lifting-pointer source patches — the markers the gate's Vite plugin removes
// for its faults (faults.mjs). sourcePatches.test.ts checks each marker
// against its file.

export const sourcePatches = [
  {
    probe: 'lifting-pointer',
    file: 'packages/react/src/primitives/Surface.tsx',
    edits: [
      {
        marker: 'if (warm && relocation && pageShows && pressing()) return',
        replacement: '',
        when: (context) => context.fault === 'press-moves-content',
      },
    ],
  },
  {
    probe: 'lifting-pointer',
    file: 'packages/react/src/primitives/surface/surfaceContentPress.ts',
    edits: [
      {
        marker: 'return handsBack && pressing() ? before : next',
        replacement: 'return next',
        when: (context) => context.fault === 'press-ignores-landing',
      },
      {
        marker: 'if (e.isTrusted) endAtClick(e)',
        replacement: '',
        when: (context) => context.fault === 'press-outlasts-click',
      },
    ],
  },
  {
    probe: 'lifting-pointer',
    file: 'packages/react/src/primitives/surface/surfacePointerLook.ts',
    edits: [
      {
        marker: 'if (looks.get(canvas) === self) look()',
        replacement: '',
        when: (context) => context.fault === 'canvas-outlives-landing',
      },
    ],
  },
  {
    probe: 'lifting-pointer',
    file: 'packages/react/src/primitives/surface/surfaceControls.ts',
    edits: [
      {
        marker: '.some((name) => !(name in POINTERLESS))',
        replacement: '.some(() => false)',
        when: (context) => context.fault === 'children-are-ornaments',
      },
    ],
  },
]
