// Root fault patches — the edits to the R3F entry that make each root fault in
// rootFaults.mjs. sourcePatches.mjs serves them with the rest of probe:lift-cover's
// patches, and sourcePatches.test.ts checks each marker against its file.
import { faults } from './faults.mjs'

export const rootFaultPatches = [
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
    edits: [{
      marker: 'const writing=placedMesh.current===this&&',
      replacement: 'const writing=',
      when: ({ fault }) => Boolean(faults[fault]?.retargetUnplaced),
    }, {
      marker: '    if (!mesh) drawBeforePaint(get)\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.removalUnseen),
    }, {
      marker: '||placedMesh.current!==mesh){',
      replacement: '){',
      when: ({ fault }) => Boolean(faults[fault]?.unplacedDensity),
    }, {
      marker: "if(resolution!=='auto'||!framePlaced)return",
      replacement: "if(resolution!=='auto')return",
      when: ({ fault }) => Boolean(faults[fault]?.unplacedDensity || faults[fault]?.paintDrawDensity),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/surfacePresenterRegistration.ts',
    edits: [{
      marker: '      queueMicrotask(() => { if (wroteColorRef.current && store.holdsPage()) drawBeforePaint(get) })\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.returnUndrawn),
    }, {
      marker: '      if (wroteColorRef.current) drawBeforePaint(get)\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.retargetUndrawn),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/surfaceHandle.ts',
    edits: [{
      marker: '    returnToPage()\n    requestCrossing(requested)\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.unpresentedHeld || faults[fault]?.runtimeKept),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/canvasFrame.ts',
    edits: [{
      marker: '    if (tracker.heldForGpu && drawsWithinLimit(tracker.framesInFlight)) release()\n',
      replacement: '    if (tracker.heldForGpu && drawsWithinLimit((globalThis as any).__liftCoverFramesInFlight?.(tracker.framesInFlight) ?? tracker.framesInFlight)) release()\n',
    }, {
      marker: '    if (!drawsWithinLimit(tracker.framesInFlight)) readFences()\n    if (drawsWithinLimit(tracker.framesInFlight)) return\n',
      replacement: '    const liftCoverInFlight = () => (globalThis as any).__liftCoverFramesInFlight?.(tracker.framesInFlight) ?? tracker.framesInFlight\n    if (!drawsWithinLimit(liftCoverInFlight())) readFences()\n    if (drawsWithinLimit(liftCoverInFlight())) return\n',
    }, {
      marker: '    const stopped = !state.internal.active && !tracker?.heldForGpu\n',
      replacement: '    const stopped = !state.internal.active\n',
      when: ({ fault }) => Boolean(faults[fault]?.heldUndrawn),
    }, {
      marker: '    if (state.internal.priority > 0 || (tracker && !drawsBeforePaintWithinLimit(tracker.framesInFlight))) {\n',
      replacement: '    const liftCoverInFlight = (globalThis as any).__liftCoverFramesInFlight?.(tracker?.framesInFlight) ?? tracker?.framesInFlight\n    if (state.internal.priority > 0 || (liftCoverInFlight !== undefined && !drawsBeforePaintWithinLimit(liftCoverInFlight))) {\n',
    }, {
      marker: '    runPaintSettles()\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.settleSkipped),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/surfaceHostBridge.tsx',
    edits: [{
      marker: '      if (host.runtime === runtime) host.setRuntime(null)\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.runtimeKept),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/FrameSurface.tsx',
    edits: [{
      marker: '      drawBeforePaint(get)\n',
      replacement: '      get().invalidate()\n',
      when: ({ fault }) => Boolean(faults[fault]?.frameRemovalUnseen),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/SurfaceRoot.tsx',
    edits: [{
      marker: '    const releaseWork = store.subscribeWork(() => { reconcile(); host.invalidate() })\n',
      replacement: '    const releaseWork = store.subscribeWork(() => { reconcile() })\n',
      when: ({ fault }) => Boolean(faults[fault]?.removalUnseen),
    }],
  },
]
