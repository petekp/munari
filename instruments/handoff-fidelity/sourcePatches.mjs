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
// rounded edge's antialiasing (decisions.md #92). corner-shade moves the
// scene's partly covered pixels two levels, interior-shade its fully
// covered pixels one, each channel toward the middle of its range so black
// and white both change, judged by the alpha the scene draws, so a corner the
// capture carries is covered as well as one the corner mask cuts. Both shift
// the encoded color the canvas receives.
// They reach every recording, but on the fixture only the rounded layouts
// have a corner ramp, so run them with HANDOFF_FIDELITY_ONLY on those layouts.
// caret-shade bounds the one shade accepted on content painted after a
// focused field (decisions.md #93): it moves the fully covered pixels two
// levels, and must fail there. interior-shade, at one level, must fail
// the focus step outside that content.
// image-shade bounds the one shade accepted on a scaled image (decisions.md
// #100): it moves the fully covered pixels two levels, and must fail the
// gallery's crossings on the photograph. interior-shade, at one level, must
// fail them off it.
// motion-frame bounds the levels accepted on content a linear translation
// moves (decisions.md #101): landed motion shows one 60 Hz frame behind the
// capture the scene last showed, and the gate must fail the landing on that
// content. Motion lands one of two ways, and the fault breaks both. `live`
// content on html-in-canvas runs in the scene and rewinds to the read of the
// capture the scene last drew; the fault rewinds it a frame further.
// Held content resumes from its pause; the fault resumes it a frame back.
// snapDOM does not honor `live` (`honorsSurfaceLive`), so its motion-live
// content is held like the rest. Run it with HANDOFF_FIDELITY_ONLY on the
// motion layouts.
// motion-upload stands beside it on `/gpu` (decisions.md #66): the tick
// uploads before its crossing step, so the landing frame can upload a paint
// the scene never draws. The fault dates the landing by that upload, and the
// gate must fail the landing. Only native `live` content rewinds, so run it
// with HANDOFF_FIDELITY_ONLY on `^fixture/gpu/motion-live native `.
// motion-landing-pause stands beside them (decisions.md #66): the landing
// frame shows the capture's pose, and each frame after it must show the
// content one frame of travel further on. The fault keeps rewound content
// paused through the landing frame and plays it on the next, so the content
// holds its pose a frame longer, and the gate must fail each landing's run-on.
// On root it also leaves the capture copy, which `matchMotion` paused to
// match, paused, and the second lift fails on the moving bar.
// Run it with HANDOFF_FIDELITY_ONLY on `^fixture/(gpu|root)/motion-live native `.
// motion-lift-behind completes each hold's pause a 60 Hz frame before the
// timeline's time, so held content steps back one or two frames as it stops
// and only the lift's stop fails
// (decisions.md #66). Run it with HANDOFF_FIDELITY_ONLY on `^fixture/(gpu|root)/motion`.
// transformed-shade bounds the two levels accepted on rotated or scaled
// content (decisions.md #104): it moves the fully covered pixels three
// levels, and must fail the logo's handoffs on its letters and the
// postcard's lift on its stamp. logo-dodge stands beside it:
// the pointer dodge chases a lean the crossing already scaled, so the letters
// land still leaning, and the gate must fail every landing on them.
// flight-shade bounds the one level allowed on gpu-studio's flight card
// (decisions.md #107): it moves the fully covered pixels two levels, and must
// fail every handoff of the card's flight, note and card-selection steps.
// selection-edge stands beside the levels accepted on a selected line's
// first and last device column (decisions.md #98): the /gpu lifting copy
// draws its selection's line boxes one device pixel right of native, and the
// gate must still fail the selection lift. html-in-canvas alone draws the
// line boxes.
// field-selection removes the text field selection that the /gpu lifting copy
// draws (decisions.md #110), and the gate must fail the note and
// card-selection lifts.

export const faults = {
  'focus-twin': {
    entries: ['gpu'],
    engines: ['snapdom'],
    steps: ['focus'],
    directions: ['page-to-scene'],
    about: 'the visual copy no longer mirrors :focus-visible, so the focus ring is missing from it',
  },
  'half-pixel': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the scene copy is drawn half a pixel lower than the page copy',
  },
  'selection-hold': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['page-to-scene'],
    about: 'a move no longer puts the document selection back',
  },
  'selection-landing': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['scene-to-page'],
    about: 'the move back to the page no longer keeps the document selection',
  },
  'corner-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'ramp',
    levels: 2,
    about: 'the scene copy draws its rounded corners two levels off',
  },
  'interior-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'interior',
    levels: 1,
    about: 'the scene copy draws its fully covered pixels one level off',
  },
  'flight-shade': {
    entries: ['gpu'],
    engines: ['native', 'snapdom'],
    steps: ['flight', 'note', 'card-selection'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'interior',
    levels: 2,
    about: 'the scene copy draws its fully covered pixels two levels off, past the one accepted on gpu-studio\'s flight card',
  },
  'caret-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: ['focus'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'caret',
    levels: 2,
    about: 'the scene copy draws its fully covered pixels two levels off, past the shade accepted after a focused field',
  },
  'image-shade': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['cross'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'scaled',
    levels: 2,
    about: 'the scene copy draws its fully covered pixels two levels off, past the shade accepted on a scaled image',
  },
  'motion-frame': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'motion',
    about: 'moving content lands one 60 Hz frame behind the capture the scene last showed',
  },
  'motion-upload': {
    entries: ['gpu'],
    engines: ['native'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'motion',
    about: 'a /gpu landing dates live content by the newest upload, which the scene may never draw',
  },
  'motion-landing-pause': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'run-on',
    about: 'rewound content stays paused through the landing frame and plays on the next',
  },
  'motion-lift-behind': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene'],
    acts: 'stop',
    about: 'a hold stops moving content one or two 60 Hz frames behind the pose the page showed',
  },
  'field-selection': {
    entries: ['gpu'],
    engines: ['native'],
    steps: ['note', 'card-selection'],
    directions: ['page-to-scene'],
    about: 'the lifting copy draws no text field selection',
  },
  'selection-edge': {
    entries: ['gpu'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['page-to-scene'],
    about: 'the lifting copy draws its selection line boxes one device pixel right of the native selection',
  },
  'transformed-shade': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['renderer', 'lift'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'transformed',
    levels: 3,
    about: 'the scene copy draws its fully covered pixels three levels off, past the two accepted on rotated or scaled content',
  },
  'logo-dodge': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['renderer'],
    directions: ['scene-to-page'],
    acts: 'transformed',
    about: 'the pointer dodge chases a lean the crossing already scaled, so the letters still lean when they land',
  },
  'selection-clear': {
    entries: ['gpu', 'root'],
    engines: ['snapdom'],
    steps: ['selection'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'a snapDOM capture clears the document selection, so the page shows none',
  },
}

// The levels each shade fault takes off the scene's encoded color.
const shadeOf = Object.fromEntries(Object.entries(faults).flatMap(([name, fault]) => (fault.levels ? [[name, fault.levels]] : [])))

// WGSL that moves each channel of `masked`, a premultiplied color, a shade
// fault's levels toward the middle of its range: darker at or above half its
// alpha, lighter below. A darkened black corner would clamp to the same pixel.
const shadedWgsl = (fault, masked) => `${masked} - vec4f((step(vec3f(${masked}.a * 0.5), ${masked}.rgb) * 2.0 - 1.0) * select(0.0, ${shadeOf[fault]}.0 / 255.0, ${fault === 'corner-shade' ? `${masked}.a > 0.0 && ${masked}.a < 1.0` : `${masked}.a >= 1.0`}), 0.0)`

// The same move in TSL, on a node holding a premultiplied encoded color.
const shadedTsl = (fault, color) => `vec4(${color}.rgb.sub(step(vec3(${color}.a.mul(0.5)), ${color}.rgb).mul(2).sub(1).mul(${fault === 'corner-shade' ? `${color}.a.greaterThan(0).and(${color}.a.lessThan(1))` : `${color}.a.greaterThanEqual(1)`}.select(float(${shadeOf[fault]} / 255), float(0)))), ${color}.a)`

// applyCornerMask's body as `munari compile` emits it into every compiled
// material (packages/cli/src/author.ts). The shade faults rewrite it where a
// manifest becomes a shader module, since compiled WGSL is data, not source.
const compiledCornerMask = 'return (color * min(1f, (mask / max(color.w, 9.999999747378752e-5f))));'
const shadedCompiledWgsl = fault => `code: manifest.wgsl.replace(${JSON.stringify(compiledCornerMask)}, ${JSON.stringify(`let masked = (color * min(1f, (mask / max(color.w, 9.999999747378752e-5f)))); return ${shadedWgsl(fault, 'masked')};`)})\n`

export const sourcePatches = [
  {
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/logo/logoScene.tsx',
    served: true,
    edits: [
      ['step(dodge.x, lx, dt)', 'step(dodge.x, px, dt)'],
      ['step(dodge.y, ly, dt)', 'step(dodge.y, py, dt)'],
      ['dodge.x.x * amp', 'dodge.x.x'],
      ['dodge.y.x * amp', 'dodge.y.x'],
    ].map(([marker, replacement]) => ({ marker, replacement, when: context => context.fault === 'logo-dodge' })),
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/core/src/paint/motionHold.ts',
    served: true,
    edits: [{
      marker: 'const ms = Number(now) - at',
      replacement: 'const ms = Number(now) - at + 1000 / 60',
      when: context => context.fault === 'motion-frame',
    }, {
      marker: 'if (animation.playState === "paused") animation.play();',
      replacement: 'if (animation.playState === "paused") { const at = Number(animation.currentTime); if (Number.isFinite(at)) animation.currentTime = at - 1000 / 60; animation.play(); }',
      when: context => context.fault === 'motion-frame',
    }, {
      marker: 'animation.currentTime = pose;',
      replacement: 'animation.currentTime = pose; requestAnimationFrame(() => animation.play()); continue;',
      when: context => context.fault === 'motion-landing-pause',
    }, {
      marker: 'copiesOf.set(animation, []);',
      replacement: 'if (typeof animation.currentTime === \'number\') animation.currentTime -= 1000 / 60 * animation.playbackRate; copiesOf.set(animation, []);',
      when: context => context.fault === 'motion-lift-behind',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    served: true,
    edits: [{
      marker: 'const nextCrossing = stepCrossingAtFrameStart(',
      replacement: 'if (surface.gpu.shownReadAt !== null) surface.gpu.shownReadAt = tex.uploadedReadAt(); const nextCrossing = stepCrossingAtFrameStart(',
      when: context => context.fault === 'motion-upload',
    }],
  },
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
      marker: 'let outCol = applyCornerMask(c, mask);',
      replacementFor: context => `let masked = applyCornerMask(c, mask); let outCol = ${shadedWgsl(context.fault, 'masked')};`,
      when: context => context.fault in shadeOf,
    }],
  },
  {
    // Every /gpu draw, built-in or compiled, places its vertices through the
    // frame's mvp, so half a pixel down in clip space reaches them all:
    // y -= w / viewport height on each column of the matrix.
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/webgpu.ts',
    served: true,
    edits: [{
      marker: 'scratch.set(mvp, 0);',
      replacement: 'scratch.set(mvp, 0); for (let column = 0; column < 4; column++) scratch[column * 4 + 1] -= scratch[column * 4 + 3] / frameCtx.viewportH;',
      when: context => context.fault === 'half-pixel',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/manifest.ts',
    served: true,
    edits: [{
      marker: 'code: manifest.wgsl\n',
      replacementFor: context => shadedCompiledWgsl(context.fault),
      when: context => context.fault in shadeOf,
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/dynamicTextures.ts',
    served: true,
    edits: [{
      marker: 'code: manifest.wgsl\n',
      replacementFor: context => shadedCompiledWgsl(context.fault),
      when: context => context.fault in shadeOf,
    }],
  },
  {
    // Every root-binding material that lands its color through encodedOutput,
    // the default, the finishes and a custom node material such as the
    // gallery's refraction, takes the shade here.
    probe: 'handoff-fidelity',
    file: 'packages/react/src/lib/surfaceOutput.ts',
    served: true,
    edits: [{
      marker: 'import { sRGBTransferEOTF, sRGBTransferOETF, vec4 } from "three/tsl";',
      replacement: 'import { float, sRGBTransferEOTF, sRGBTransferOETF, step, vec3, vec4 } from "three/tsl";',
      when: context => context.fault in shadeOf,
    }, {
      marker: 'const alpha = encoded.a;',
      replacementFor: context => `encoded = ${shadedTsl(context.fault, 'encoded')}; const alpha = encoded.a;`,
      when: context => context.fault in shadeOf,
    }],
  },
  {
    // The postcard lands its capture through Three's own output rather than
    // encodedOutput, so the shades rewrite its color node.
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/postcard/PostcardMaterial.tsx',
    served: true,
    edits: [{
      marker: 'import { frontFacing, output, vec4 } from "three/tsl";',
      replacement: 'import { float, frontFacing, output, step, vec3, vec4 } from "three/tsl";',
      when: context => context.fault in shadeOf,
    }, {
      marker: 'created.colorNode = decodeSurfaceColor(surface.map)',
      replacementFor: context => `created.colorNode = decodeSurfaceColor(${shadedTsl(context.fault, 'surface.map')})`,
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
      marker: 'snap(v - layer.left) - frame.left',
      replacement: 'snap(v - layer.left) - frame.left + 1 / dpr',
      when: context => context.fault === 'selection-edge',
    }, {
      marker: 'if (drawsLineBoxes) drawFieldSelection(live, copy)',
      replacement: 'if (drawsLineBoxes) void live',
      when: context => context.fault === 'field-selection',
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
