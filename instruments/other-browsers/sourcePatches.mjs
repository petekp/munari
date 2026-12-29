// other-browsers source patches — the edits the gate's Vite plugin makes for
// its faults (faults.mjs). sourcePatches.test.ts checks each marker against
// its file.

export const sourcePatches = [
  {
    probe: 'other-browsers',
    file: 'packages/react/src/primitives/surface/untransformedBox.ts',
    edits: [
      {
        marker: 'if (!typed) return used\n    const value = typed.get(name)',
        replacement: 'const value = typed?.get(name)',
        when: (context) => context.fault === 'typed-om-assumed',
      },
    ],
  },
  {
    probe: 'other-browsers',
    file: 'packages/core/src/pointer/pressMouse.ts',
    edits: [
      {
        marker: 'clickFocusingLabel(clickTarget, () => relay(clickTarget, click))',
        replacement: 'clickFocusingLabel(clickTarget, () => {})',
        when: (context) => context.fault === 'relay-loses-click',
      },
    ],
  },
  {
    probe: 'other-browsers',
    file: 'packages/react/src/snapdom.ts',
    edits: [
      {
        marker: "wrapper.style.setProperty('transform', `translate(${-clip.x}px,${-clip.y}px)`, 'important')",
        replacement: "svg.setAttribute('viewBox', `${clip.x} ${clip.y} ${clip.width} ${clip.height}`)",
        when: (context) => context.fault === 'viewbox-crops-field',
      },
    ],
  },
]
