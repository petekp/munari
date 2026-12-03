// Lab-interactions source patches — the observation point detail-tuning.mjs serves into the ink field.
// sourcePatches.test.ts checks each marker against its file.
export const sourcePatches = [
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/refraction/refractionField.tsx',
    edits: [{
      marker: '  return rig\n',
      replacement: `  window.__inkFieldProof = {rig,config:cfg,stage:()=>[stageW,stageH]}
  return rig
`,
    }],
  },
]
