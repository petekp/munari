// environment-bake source patches — the edits the probe's Vite plugin makes
// for its deliberate faults (faults.mjs), named by ENV_BAKE_FAULT.
// sourcePatches.test.ts checks each marker against its file.

import { faultGate } from './faults.mjs'

export const faults = faultGate.faults

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'environment-bake',
    file: 'packages/react/src/primitives/environment/environmentPacing.ts',
    edits: [
      {
        marker: 'export const LIVE_BAKE_GPU_SHARE = 1 / 3',
        replacement: 'export const LIVE_BAKE_GPU_SHARE = 1',
        when: when('whole-gpu'),
      },
    ],
  },
  {
    probe: 'environment-bake',
    file: 'packages/react/src/primitives/environment/environmentSession.ts',
    edits: [
      {
        marker: 'const gpuStart = (): number => (unmeasured && lastGpuMs === null ? Infinity : gpuBudgetStart(gpuBudget))',
        replacement: 'const gpuStart = (): number => (unmeasured && lastGpuMs === null ? Infinity : -Infinity)',
        when: when('unpaced'),
      },
    ],
  },
]
