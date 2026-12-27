// Handoff-fidelity source patches — the served edits that make each
// deliberate fault (faults.mjs describes what each must break).

import { faults } from './faults.mjs'

export { faults }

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
export const compiledCornerMask = 'return (color * min(1f, (mask / max(color.w, 9.999999747378752e-5f))));'
const shadedCompiledWgsl = fault => `code: manifest.wgsl.replace(${JSON.stringify(compiledCornerMask)}, ${JSON.stringify(`let masked = (color * min(1f, (mask / max(color.w, 9.999999747378752e-5f)))); return ${shadedWgsl(fault, 'masked')};`)})\n`

export const sourcePatches = [
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
    served: true,
    // Two guards keep an unplaced mesh from proposing a density: placedMesh,
    // and framePlaced in the draw before the paint. The fault removes both.
    edits: [
      { marker: ' || placedMesh.current !== mesh) {', replacement: ') {', when: context => context.fault === 'unplaced-raster-density' },
      { marker: 'if (resolution !== "auto" || !framePlaced) return;', replacement: 'if (resolution !== "auto") return;', when: context => context.fault === 'unplaced-raster-density' },
    ],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/surface/surfacePageSlotDeviceGrid.ts',
    served: true,
    edits: [{
      marker: 'const next = offset && (offset[0] || offset[1])',
      replacement: 'const next = false && offset && (offset[0] || offset[1])',
      when: context => context.fault === 'page-grid',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/logo/logoScene.tsx',
    served: true,
    edits: [
      ['stepSpring(dodge.x, lx, dt)', 'stepSpring(dodge.x, px, dt)'],
      ['stepSpring(dodge.y, ly, dt)', 'stepSpring(dodge.y, py, dt)'],
      ['dodge.x.x * amp', 'dodge.x.x'],
      ['dodge.y.x * amp', 'dodge.y.x'],
    ].map(([marker, replacement]) => ({ marker, replacement, when: context => context.fault === 'logo-dodge' })),
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/surface/surfaceHostSpace.ts',
    served: true,
    edits: [{ marker: 'const [width, height] = untransformedBox(element)', replacement: 'const [width, height] = [rect.width / hostSpaceScale(space)[0], rect.height / hostSpaceScale(space)[1]]', when: context => context.fault === 'host-space-rect-size' }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/core/src/paint/alphaDiscard.ts',
    served: true,
    edits: [{ marker: 'export const ALPHA_DISCARD_FLOOR =', replacement: 'export const ALPHA_DISCARD_FLOOR = 0.004 ||', when: context => context.fault === 'discard-floor' }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/logo/logoNodes.ts',
    served: true,
    edits: [{ marker: 'Discard(outC.a.lessThan(', replacement: 'Discard(outC.a.lessThan(0.004)); Discard(outC.a.lessThan(', when: context => context.fault === 'logo-edge-alpha' }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/logo/Logo.tsx',
    served: true,
    edits: [{ marker: 'seedWord(WORD.length, makeRng(SEED0), knobs)', replacement: 'seedWord(WORD.length, makeRng(SEED0), LOGO_DEFAULTS)', when: context => context.fault === 'logo-boot-lean' }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'apps/lab/src/scenes/logo/logoMotion.ts',
    served: true,
    edits: [{ marker: 'if (atRest) {', replacement: 'if (false) {', when: context => context.fault === 'logo-boot-lean' }],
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
      marker: 'if (animation.playState === "paused") unpauseAtPose(animation);',
      replacement: 'if (animation.playState === "paused") { const at = Number(animation.currentTime); if (Number.isFinite(at)) animation.currentTime = at - 1000 / 60; unpauseAtPose(animation); }',
      when: context => context.fault === 'motion-frame',
    }, {
      marker: 'if (keeps) unpauseAtPose(animation);',
      replacement: 'if (keeps) requestAnimationFrame(() => animation.play());',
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
    file: 'packages/react/src/gpu/frameUniforms.ts',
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
      marker: 'el.parentElement?.tagName === ',
      replacement: 'el.parentElement?.tagName === "" && el.parentElement?.tagName === ',
      when: context => context.fault === 'selection-origin',
    }, {
      marker: 'drawFieldSelection(live, copy, colors)',
      replacement: 'void live',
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
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/snapdomSelection.ts',
    served: true,
    edits: [{
      marker: 'drawBlock(target, block)',
      replacement: 'void drawBlock',
      when: context => context.fault === 'selection-undrawn',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/surfaceDomHold.ts',
    served: true,
    edits: [{
      marker: 'const hidePage = Boolean(params.exclusive && !params.pageHeld)',
      replacement: 'const hidePage = Boolean(params.exclusive && (!params.pageHeld || (params.holdNode !== params.pageNode && params.phase === "lifting")))',
      when: context => context.fault === 'element-hold-early',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/surfaceResources.ts',
    served: true,
    edits: [{
      marker: 'setSurfaceHeld(page, surfaceElementOf(page), state, false)',
      replacement: 'requestAnimationFrame(() => requestAnimationFrame(() => setSurfaceHeld(page, surfaceElementOf(page), state, false)))',
      when: context => context.fault === 'element-release-late',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/primitives/elementCopyPlacement.ts',
    served: true,
    edits: [{
      marker: 'const { moved, shift } = placed;',
      replacement: 'const { moved } = placed;\n\tconst shift = [0, 0];',
      when: context => context.fault === 'element-layer-phase',
    }],
  },
  {
    probe: 'handoff-fidelity',
    file: 'packages/react/src/gpu/Surface.tsx',
    served: true,
    edits: [{
      marker: 'holdEl: exclusive ? copy.element : null,\n\t\tchromeEl: copy.element\n',
      replacement: 'holdEl: exclusive ? copy.element : null,\n\t\tchromeEl: liveRoot\n',
      when: context => context.fault === 'element-pad',
    }],
  },
]
