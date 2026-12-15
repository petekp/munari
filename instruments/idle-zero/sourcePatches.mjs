// Idle-zero source patches — the placement observer, the renderer frame
// step or Surface.Prewarm served with one part broken, so the cases that catch each fault can be
// shown to fail.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  poll: { about: 'the observer never rests, so a page at rest keeps reading placements every frame' },
  traps: { about: 'no box is held by IntersectionObservers at rest, so a move by a style sheet, a layout shift or a transform goes unreported' },
  mutations: { about: "no ancestor's style, class or children are observed at rest, so a clip that changes without moving the box goes unreported" },
  'three-field': { about: "three's renderer has no `_animation` field, so three's own loop keeps running at rest" },
  'three-step': { about: "three's loop is taken off requestAnimationFrame but its step never runs, so drawn frames keep a stale frame id and TSL time" },
  'prewarm-presenter': { about: "Surface.Prewarm compiles its stand-ins as presenters, which count as held back until adopted, so a canvas that mounts one never reports a complete draw" },
}

const when = (fault) => (context) => context.fault === fault

export const sourcePatches = [{
  probe: 'idle-zero',
  file: 'packages/react/src/primitives/surface/surfacePlacement.ts',
  edits: [
    { marker: '  else rest()\n', replacement: '  else frame = requestAnimationFrame(tick)\n', when: when('poll') },
    { marker: '    if (width <= 1 || height <= 1) continue\n', replacement: '    continue\n', when: when('traps') },
    { marker: '  for (const node of ancestors) mutations.observe(', replacement: '  for (const node of []) mutations.observe(', when: when('mutations') },
  ],
}, {
  probe: 'idle-zero',
  file: 'packages/react/src/primitives/surface/rendererFrames.ts',
  edits: [
    { marker: "if (!('_animation' in renderer)) return null", replacement: "if (!('_animationRemoved' in renderer)) return null", when: when('three-field') },
    { marker: '      step?.(performance.now())\n', replacement: '\n', when: when('three-step') },
  ],
}, {
  probe: 'idle-zero',
  file: 'packages/react/src/primitives/surface/SurfacePrewarm.tsx',
  edits: [
    { marker: 'started.push(compiler.prewarm(mesh, drawable.material))', replacement: 'started.push(compiler.compile(mesh, drawable.material))', when: when('prewarm-presenter') },
  ],
}]
