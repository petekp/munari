// lift-cover source patches — the per-frame recorder every run serves, and the deliberate
// faults, one per case. sourcePatches.test.ts checks each marker against its file.
//
// The recorder tags each draw item with the Surface that pushed it, keeps the
// renderer's encoded draws and whether each wrote color, and hands every
// submission to the page's `__liftCoverFrame` (pageRecorder.mjs).
//
// Each fault acts on gpu-studio's backdrop pair, where Glass Refract sits over
// Backdrop Signal, and forces one case on the glass.
export const faults = {
  'landed-first': { caseId: 'landed-first', description: 'the glass keeps its page copy for its first 20 frames in the scene, so the card below lands while the glass still lifts' },
  'landed-before-lift': { caseId: 'landed-before-lift', alsoShows: ['held-on-page'], description: 'the glass enters the scene 1.5 s after mount, so the card below has landed when the glass lifts; until then the glass is on the page under it' },
  'held-on-page': { caseId: 'held-on-page', description: 'the glass never enters the scene, so it stays on the page under the card below' },
}

const gpuStudioMaterials = 'apps/lab/src/scenes/gpu-studio/gpuStudioMaterials.tsx'
const glassInScene = '          <Surface\n            canvasId={canvasId}\n            inScene\n            size={[170, 120]}'

export const sourcePatches = [
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    edits: [{
      marker: '      pageEl: () => surface.props.pageEl,\n',
      replacement: '      pageEl: () => surface.props.pageEl,\n      liftCoverState: () => surface,\n',
    }, {
      marker: '    mounted: true,\n',
      replacement: '    mounted: true,\n    liftCoverListed: (globalThis as any).__liftCoverListed?.(() => surface),\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    edits: [
      {
        marker: '  surface.props.member?.collect(frame.items, firstItem, cardItem)\n',
        replacement: '  for (let i = firstItem; i < frame.items.length; i++) (frame.items[i] as any).__liftCoverOwner = surface.id\n' +
          '  ;(cardItem as any).__liftCoverCard = true\n' +
          '  surface.props.member?.collect(frame.items, firstItem, cardItem)\n',
      },
      {
        marker: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady()\n",
        replacement: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !(globalThis as any).__liftCoverWithhold?.(surface.id, mat)\n",
        when: ({ fault }) => fault === 'landed-first',
      },
    ],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/webgpu.ts',
    edits: [{
      marker: '      reveal?.submitted()\n      return receipts.length\n',
      replacement: '      ;(globalThis as any).__liftCoverEncoded = receipts.map((r) => ({ item: r.item, color: r.receipt.colorWritten && r.receipt.triangles > 0 }))\n' +
        '      reveal?.submitted()\n      return receipts.length\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/gpuEngine.ts',
    edits: [{
      marker: '  renderer.render(frame.items, uniforms)\n',
      replacement: '  ;(globalThis as any).__liftCoverEncoded = null\n  renderer.render(frame.items, uniforms)\n' +
        '  ;(globalThis as any).__liftCoverFrame?.(host, internal ? [...internal.surfaces.values()] : [], frame.items, (globalThis as any).__liftCoverEncoded)\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: gpuStudioMaterials,
    prefixFor: ({ fault }) => fault === 'landed-before-lift'
      ? "import { useEffect as useLiftCoverEffect, useState as useLiftCoverState } from 'react'\n" +
        'function useLiftCoverLate(ms: number) {\n' +
        '  const [on, setOn] = useLiftCoverState(false)\n' +
        '  useLiftCoverEffect(() => { const t = setTimeout(() => setOn(true), ms); return () => clearTimeout(t) }, [ms])\n' +
        '  return on\n}\n'
      : '',
    edits: [{
      marker: glassInScene,
      replacementFor: ({ fault }) => glassInScene.replace('inScene', fault === 'held-on-page' ? 'inScene={false}' : 'inScene={useLiftCoverLate(1500)}'),
      when: ({ fault }) => fault === 'landed-before-lift' || fault === 'held-on-page',
    }],
  },
]
