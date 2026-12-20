// Stress sections — the stress page's sections in run order, each loaded
// only when it runs, so the page pays for one section's bindings at a time.
//
// Ownership: each section module owns its fixture and checks; this list owns
// order, engines, limits and the one-line pressure each section applies.

import type { StressEngine, StressSection } from './stressHarness'

const CAPTURING: readonly StressEngine[] = ['html-in-canvas', 'snapdom']

export const STRESS_SECTIONS: readonly StressSection[] = [
  {
    id: 'handoff-gpu',
    title: '/gpu handoff',
    pressure: '4×N Surfaces, exclusive and not, requests flipped every frame, color changed mid-lift',
    engines: CAPTURING,
    limitMs: 60_000,
    load: () => import('./stressGpuHandoff'),
  },
]
