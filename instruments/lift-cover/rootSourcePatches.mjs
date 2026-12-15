// Root fault patches — the edits to the R3F entry that make each root fault in
// rootFaults.mjs. sourcePatches.mjs serves them with the rest of probe:lift-cover's
// patches, and sourcePatches.test.ts checks each marker against its file.
import { faults } from './faults.mjs'

export const rootFaultPatches = [
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
    edits: [{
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
      marker: "  useLayoutEffect(() => {\n    if (presentation === 'manual') return\n    outOfViewRef.current = false\n",
      replacement: "  useEffect(() => {\n    if (presentation === 'manual') return\n    outOfViewRef.current = false\n",
      when: ({ fault }) => Boolean(faults[fault]?.presenterPassive),
    }, {
      marker: "  useLayoutEffect(() => {\n    return presentation === 'manual'\n",
      replacement: "  useEffect(() => {\n    return presentation === 'manual'\n",
      when: ({ fault }) => Boolean(faults[fault]?.presenterPassive),
    }, {
      marker: '      queueMicrotask(() => { if (wroteColorRef.current && store.holdsPage()) drawBeforePaint(get) })\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.returnUndrawn),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/surfaceHandle.ts',
    edits: [{
      marker: '      returnToPage()\n      requestCrossing(requested)\n',
      replacement: '',
      when: ({ fault }) => Boolean(faults[fault]?.unpresentedHeld || faults[fault]?.runtimeKept),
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
