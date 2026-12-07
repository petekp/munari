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
// selection. selection-landing keeps the selection through the lift and drops
// it only when the content moves back to the page, so it fails scene to page
// alone: the scene frame draws the live node's highlight and the landed page
// shows none. selection-clear is its snapDOM peer. The copy never draws the
// highlight (decisions.md #91), so the gate requires the page to show the
// selection before the lift and after the landing.
//
// corner-shade and interior-shade bound the one shade the gate accepts on a
// rounded edge's antialiasing (decisions.md #92). corner-shade darkens the
// scene's partly covered pixels by two levels, interior-shade its fully
// covered pixels by one, judged by the alpha the scene draws, so a corner the
// capture carries is covered as well as one the corner mask cuts. Both shift
// the encoded color the canvas receives.
// They reach every recording, but on the fixture only the rounded layouts
// have a corner ramp, so run them with HANDOFF_FIDELITY_ONLY on those layouts.
// caret-shade bounds the one shade accepted on content painted after a
// focused field (decisions.md #93): it darkens the fully covered pixels by
// two levels, and must fail there. interior-shade, at one level, must fail
// the focus step outside that content.
// selection-edge stands beside the levels accepted on a selected line's
// first and last device column (decisions.md #98): the /gpu lifting copy
// draws its selection's line boxes one device pixel right of native, and the
// gate must still fail the selection lift. html-in-canvas alone draws the
// line boxes.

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
  'selection-landing': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    trips: [['selection', 'scene-to-page']],
    about: 'the move back to the page no longer keeps the document selection',
  },
  'corner-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    trips: ['plain', 'focus', 'selection'].flatMap(step => [[step, 'page-to-scene'], [step, 'scene-to-page']]),
    acts: 'ramp',
    about: 'the scene copy draws its rounded corners two levels darker',
  },
  'interior-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    trips: ['plain', 'focus', 'selection'].flatMap(step => [[step, 'page-to-scene'], [step, 'scene-to-page']]),
    acts: 'interior',
    about: 'the scene copy draws its fully covered pixels one level darker',
  },
  'caret-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    trips: [['focus', 'page-to-scene'], ['focus', 'scene-to-page']],
    acts: 'caret',
    about: 'the scene copy draws its fully covered pixels two levels darker, past the shade accepted after a focused field',
  },
  'selection-edge': {
    entries: ['gpu'],
    engines: ['native'],
    trips: [['selection', 'page-to-scene']],
    about: 'the lifting copy draws its selection line boxes one device pixel right of the native selection',
  },
  'selection-clear': {
    entries: ['gpu', 'root'],
    engines: ['snapdom'],
    trips: [['selection', 'page-to-scene'], ['selection', 'scene-to-page']],
    about: 'a snapDOM capture clears the document selection, so the page shows none',
  },
}

// The levels each shade fault takes off the scene's encoded color.
const shadeOf = { 'corner-shade': 2, 'interior-shade': 1, 'caret-shade': 2 }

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
    }, {
      marker: 'let outCol = applyCornerMask(c, mask);',
      replacementFor: context => `let masked = applyCornerMask(c, mask); let outCol = masked - select(vec4f(0.0), vec4f(vec3f(${shadeOf[context.fault]}.0 / 255.0), 0.0), ${context.fault === 'corner-shade' ? 'masked.a > 0.0 && masked.a < 1.0' : 'masked.a >= 1.0'});`,
      when: context => context.fault in shadeOf,
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/surface/surfaceMeshMaterial.ts',
    served: true,
    edits: [{
      marker: 'import { Discard, Fn, diffuseColor, float, mix, positionLocal, step, texture as textureNode, uniform, uv, vec2, vec3 } from "three/tsl";',
      replacement: 'import { Discard, Fn, diffuseColor, float, mix, positionLocal, step, texture as textureNode, uniform, uv, vec2, vec3, vec4 } from "three/tsl";',
      when: context => context.fault in shadeOf,
    }, {
      marker: 'created.outputNode = encodedOutput(covered);',
      replacementFor: context => `created.outputNode = encodedOutput(vec4(covered.rgb.sub(${context.fault === 'corner-shade' ? 'covered.a.greaterThan(0).and(covered.a.lessThan(1))' : 'covered.a.greaterThanEqual(1)'}.select(float(${shadeOf[context.fault]} / 255), float(0))), covered.a));`,
      when: context => context.fault in shadeOf,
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
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/surfaceDomHold.ts',
    served: true,
    edits: [{
      marker: 'if (returning) source?.repaint({ immediate: true });',
      replacement: 'liveNode.ownerDocument.getSelection()?.removeAllRanges(); if (returning) source?.repaint({ immediate: true });',
      when: context => context.fault === 'selection-landing',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/Surface.tsx',
    served: true,
    edits: [{
      marker: 'if (liveRoot && liveRoot.parentElement !== holder && (holder.isConnected || liveRoot.isConnected)) moveRetained(liveRoot, holder);',
      replacement: 'if (liveRoot && liveRoot.parentElement !== holder && (holder.isConnected || liveRoot.isConnected)) { moveRetained(liveRoot, holder); liveRoot.ownerDocument.getSelection()?.removeAllRanges(); }',
      when: context => context.fault === 'selection-landing',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/surfaceSelectionCopy.ts',
    served: true,
    edits: [{
      marker: 'snap(v - frame.left)',
      replacement: 'snap(v - frame.left) + 1 / dpr',
      when: context => context.fault === 'selection-edge',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/snapdom.ts',
    served: true,
    edits: [{
      marker: 'const capture = await snapdom(element, {',
      replacement: 'element.ownerDocument.getSelection()?.removeAllRanges(); const capture = await snapdom(element, {',
      when: context => context.fault === 'selection-clear',
    }],
  },
]
