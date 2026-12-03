// Glass-effects source patches — the markers the probe's Vite plugin replaces in the Glass scene.
// sourcePatches.test.ts checks each one against its file.
const panelView = 'panels.map(({label, group, half, params, blobs, rects, ripples, glows}) => ({label, group, half, params, blobs, rects, ripples, glows}))'

export const sourcePatches = [
  {
    probe: 'glass-effects',
    file: 'apps/lab/src/scenes/glass/glassSdfNodes.ts',
    edits: [{
      // The blit owns tone mapping, so renderer.toneMapping no longer reaches
      // it. The fixture's exact tint and ripple contrast are measured without
      // tone mapping, as they were when the blit read the renderer's setting.
      marker: 'toneMapping(THREE.NeutralToneMapping, 1,',
      replacement: 'toneMapping(globalThis.__glassEffects ? THREE.NoToneMapping : THREE.NeutralToneMapping, 1,',
    }],
  },
  {
    probe: 'glass-effects',
    file: 'apps/lab/src/scenes/glass/glassSdf.tsx',
    prefixFor: context => `import {isCompleteDraw as __glassEffectsIsCompleteDraw} from ${JSON.stringify(context.completeDrawModule)};\n`,
    edits: [
      {
        marker: '    const now = clock.elapsedTime',
        replacement: `    globalThis.__glassEffects?.beforeFrame({gl, scene, camera, THREE, panels: ${panelView}})
    const now = globalThis.__glassEffects?.active ? globalThis.__glassEffects.time : clock.elapsedTime`,
      },
      {
        marker: '      u.time.value = restClock ? restClock.time() : now',
        replacement: '      u.time.value = globalThis.__glassEffects?.active ? now : restClock ? restClock.time() : now',
      },
      {
        marker: '    panels.sort((a, b) => a.depth - b.depth)',
        replacement: `    panels.sort((a, b) => globalThis.__glassEffects?.wrongSort
      ? b.group.current!.getWorldPosition(new THREE.Vector3()).distanceToSquared(camera.position) - a.group.current!.getWorldPosition(new THREE.Vector3()).distanceToSquared(camera.position)
      : a.depth - b.depth)`,
      },
      {
        marker: '    for (const p of presentedPanels) {',
        replacement: `    globalThis.__glassEffects?.afterFrame({gl, scene, camera, THREE, isCompleteDraw: () => __glassEffectsIsCompleteDraw(gl), invalidate, panels: ${panelView}})
    for (const p of presentedPanels) {`,
      },
    ],
  },
]
