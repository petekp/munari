// lift-cover source patches — the per-frame recorder every run serves, and the deliberate
// faults. sourcePatches.test.ts checks each marker against its file.
//
// The recorder tags each draw item with the Surface that pushed it, keeps the
// renderer's encoded draws and whether each wrote color, and hands every
// submission to the page's `__liftCoverFrame` (pageRecorder.mjs). It also times
// the landing law on each submission that has landings, and records how long each
// Surface it withheld waited before it landed.
//
// Each fault acts on gpu-studio's backdrop pair, where Glass Refract sits over
// Backdrop Signal, and forces one case on the glass. `late-glass` is a stress
// with no case: it makes the glass land last, which the landing law
// (decisions.md #111) must absorb.
//
// The stress is timed, not counted in frames, because the card below waits on a ms
// clock. 20 frames took about 330 ms on m2, while on CI the card below waited 521 to
// 849 ms before the 500 ms bound released it. Under the 750 ms stress the card below
// waited at most 1,352 ms on CI, 648 ms inside the 2 s bound (2026-12-10).
export const LATE_GLASS_MS = 750
export const FAULTS_WITH_LATE_GLASS = ['late-glass', 'landed-first', 'short-landing-wait']

export const faults = {
  'late-glass': { caseId: null, description: 'the glass keeps its page copy for its first 750 ms in the scene, so the landing law must hold the card below until the glass can land' },
  'landed-first': { caseId: 'landed-first', description: 'late-glass with the landing law switched off, so the card below lands while the glass still lifts' },
  'short-landing-wait': { caseId: 'landed-first', description: 'late-glass with the landing bound at 250 ms, a third of the stress, so the card below stops waiting at least 500 ms before the glass can land' },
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
        marker: '  const sectionDecides = surface.props.member?.collect(frame.items, firstItem, cardItem) === true\n',
        replacement: '  for (let i = firstItem; i < frame.items.length; i++) (frame.items[i] as any).__liftCoverOwner = surface.id\n' +
          '  ;(cardItem as any).__liftCoverCard = true\n' +
          '  const sectionDecides = surface.props.member?.collect(frame.items, firstItem, cardItem) === true\n',
      },
      {
        marker: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady()\n",
        replacement: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !(globalThis as any).__liftCoverWithhold?.(surface.id, mat)\n",
        when: ({ fault }) => FAULTS_WITH_LATE_GLASS.includes(fault),
      },
    ],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceLanding.ts',
    edits: [{
      marker: '  const order = landings.map(',
      replacement: '  return\n  const order = landings.map(',
      when: ({ fault }) => fault === 'never',
    }, {
      marker: 'export const LANDING_WAIT_MS = 2000\n',
      replacement: 'export const LANDING_WAIT_MS = 250\n',
      when: ({ fault }) => fault === 'short-landing-wait' || fault === 'landed-first',
    }, {
      marker: '      if (waitEnded) landing.wait.since = null\n',
      replacement: '      if (waitEnded && landing.wait.since !== null) (globalThis as any).__liftCoverWaits?.push(now - landing.wait.since)\n      if (waitEnded) landing.wait.since = null\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/webgpuDraws.ts',
    edits: [{
      marker: '  if (items.landings) withholdLandings(items, items.landings, withheld, prepare, landingOrder(items), now)\n',
      replacement: '  if (items.landings) {\n    const liftCoverStart = performance.now()\n' +
        '    withholdLandings(items, items.landings, withheld, prepare, landingOrder(items), now)\n' +
        '    ;(globalThis as any).__liftCoverLawMs?.push(performance.now() - liftCoverStart)\n  }\n',
    }],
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
