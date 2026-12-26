// edge-light-neighbours source patches — a glow that no page card stops, as
// the edge light first shipped, and one that follows a page card a frame late.

export const faults = {
  uncut: 'the glow also lights the faces of cards on the page',
  late: 'the glow follows a change to a page card one frame late',
}

export const sourcePatches = [{
  probe: 'edge-light-neighbours',
  file: 'packages/react/src/primitives/surface/pageCardCuts.ts',
  edits: [{
    marker: '    if (isHidden) return false\n',
    replacement: '    if (isHidden || card.owner !== owner) return false\n',
    when: ({ fault }) => fault === 'uncut',
  }, {
    marker: '      else redraw()\n',
    replacement: '      else requestAnimationFrame(redraw)\n',
    when: ({ fault }) => fault === 'late',
  }],
}]
