// Handoff-fidelity source patches — the deliberate faults the gate must catch.
// Each fault breaks one thing a handoff has to keep, in the served library
// code. A gate run with HANDOFF_FIDELITY_FAULT=<name> must fail, on every
// recording of an entry and engine the fault reaches, on some handoff of each
// step and direction the fault names (run.mjs checks it). One action can make
// several hold changes, so the fault shows on one of them.
//
// focus-twin reaches the /gpu lifting copy under snapDOM, page to scene: a
// clone is the only copy where the [data-focus-visible] twin stands in for
// :focus-visible. html-in-canvas draws the live, focused node, and snapDOM
// reads the live node's computed style, so both keep the ring without the
// twin. selection-hold reaches html-in-canvas only, since snapDOM moves no
// node. It fails page to scene; back on the page, both frames lack the
// selection.

export const faults = {
  'focus-twin': {
    entries: ['gpu'],
    engines: ['snapdom'],
    trips: [['focus', 'page-to-scene']],
    about: 'the visual copy no longer mirrors :focus-visible, so the focus ring is missing from it',
  },
  'half-pixel': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    trips: ['plain', 'focus', 'selection'].flatMap(step => [[step, 'page-to-scene'], [step, 'scene-to-page']]),
    about: 'the scene copy is drawn half a pixel lower than the page copy',
  },
  'selection-hold': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    trips: [['selection', 'page-to-scene']],
    about: 'a move no longer puts the document selection back',
  },
}

export const sourcePatches = [
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/domSnapshot.ts',
    served: true,
    edits: [{
      marker: 'target.toggleAttribute("data-focus-visible", original.matches(":focus-visible"));',
      replacement: 'target.toggleAttribute("data-focus-visible", false);',
      when: context => context.fault === 'focus-twin',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/gpuGeometry.ts',
    served: true,
    edits: [{
      marker: 'out.pos = frame.mvp * vec4f(position, 1.0);',
      replacement: 'out.pos = frame.mvp * vec4f(position, 1.0); out.pos.y -= out.pos.w / frame.viewport.y;',
      when: context => context.fault === 'half-pixel',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/surface/matchDom.ts',
    served: true,
    edits: [{
      marker: '_localRect.top = rect.top - viewport.top;',
      replacement: '_localRect.top = rect.top - viewport.top + 0.5;',
      when: context => context.fault === 'half-pixel',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/retainedMove.ts',
    served: true,
    edits: [{
      marker: 'if (held) held[0].ownerDocument?.getSelection()?.setBaseAndExtent(...held);',
      replacement: 'void held;',
      when: context => context.fault === 'selection-hold',
    }],
  },
]
