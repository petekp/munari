// Lift-latency source patches — the served edit that makes the deliberate fault.

export const faults = {
  'settle-late': {
    engine: 'snapdom',
    about: 'a rasterized capture waits three more frames after a pending pause or play lands',
  },
}

export const sourcePatches = [
  {
    probe: 'lift-latency',
    file: 'packages/core/src/paint/rasterizedSource.ts',
    served: true,
    edits: [{
      marker: 'if (settling) await settling',
      replacement: 'if (settling) { await settling; for (let frame = 0; frame < 3; frame++) await new Promise(resolve => requestAnimationFrame(resolve)) }',
      when: context => context.fault === 'settle-late',
    }],
  },
]
