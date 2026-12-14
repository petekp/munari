// Light-lamp source patches — the markers the lamp probes replace in the served lamp modules.
// sourcePatches.test.ts checks each one against its file. A spacing-only change
// removed the lamp freeze control once (2026-09-07); a missing marker must stop the instrument.
export const sourcePatches = [
  {
    probe: 'light-lamp',
    file: 'apps/lab/src/scenes/light/lightBulb.ts',
    edits: [
      {
        marker: '  return {\n    group,',
        replacement: '  window.__lamp={group,body,cord,values,backdrop:backdrop.values};\n  return {\n    group,',
      },
      { marker: '      group.visible=true;', replacement: '      if(window.__freezeLamp)return;\n      group.visible=true;' },
    ],
  },
  {
    probe: 'light-lamp',
    file: 'apps/lab/src/scenes/light/LightLamp.tsx',
    edits: [
      {
        marker: 'state.bulb.drew = bulbWait.draw(() => bulbPipeline.render(state.bulb.scene, state.bulb.camera))',
        replacement: 'window.__lampGpuStart?.();\n          state.bulb.drew = bulbWait.draw(() => bulbPipeline.render(state.bulb.scene, state.bulb.camera));\n          window.__lampGpuEnd?.();\n          if (state.bulb.drew) window.__lampRendered?.(state.bulb.renderer.domElement)',
      },
    ],
  },
  {
    probe: 'light-lamp',
    file: 'apps/lab/src/scenes/light/lightBulbCanvas.ts',
    edits: [
      {
        marker: '      pass.bulb = bulb',
        replacement: '      window.__lampRenderer=renderer;\n      window.__lampRedraw=()=>state.draw();\n      pass.bulb = bulb',
      },
    ],
  },
  {
    probe: 'light-lamp',
    file: 'apps/lab/src/scenes/light/lightLampBackdrop.ts',
    edits: [{
      marker: '  return {\n    values,',
      replacement: '  window.__lampPaintCount=()=>source?.paintCount()??0;\n  return {\n    values,',
    }],
  },
]
