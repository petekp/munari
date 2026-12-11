// lift-cover source patches — the per-frame recorder every run serves, and the deliberate
// faults. sourcePatches.test.ts checks each marker against its file.
//
// The recorder tags each draw item with the Surface that pushed it, keeps the
// renderer's encoded draws and whether each wrote color, and hands every
// submission to the page's `__liftCoverFrame` (pageRecorder.mjs). It also times
// the landing law on each submission that has landings, and tells the page recorder
// when the law starts to withhold a Surface, so the recorder can time each wait.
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
export const FAULTS_WITH_LATE_GLASS = ['late-glass', 'landed-first']

// `short-landing-wait` once held the glass for the late-glass 750 ms, and showed only if
// a submission fell between the card's 250 ms bound and that 750 ms. A frame that ran
// past both landed the two together: on CI (run 48654171392) Backdrop Signal waited
// 784 ms and showed nothing in 1 snapDOM DPR 2 switch in 8, and one 800 ms busy frame at
// the start of its wait did the same in 7 of 8 switches on m2 (2026-12-10). So the glass
// is held in submissions instead: until the one after the card starts waiting, whose
// frame stalls past the bound. The card then lands at its bound one submission before
// the glass can. With the 2 s bound the card still waits on that submission, and the two
// land together.
const WAIT_STALL_MS = 1000

// Three stresses take the glass past the 2 s bound (decisions.md #111). Under
// `failed-glass` its material rejects, so it can never land, and the card below must not
// wait for it. Under `stalled-glass` the glass lifts for 8 s and Backdrop Signal enters
// the scene 2.5 s after the tab opens; the card below must wait out its own bound for
// the slow lift above it, however long that lift has run. `slow-stalled-glass` also
// slows every frame by 240 ms, to about 4 frames a second, where the bound must still
// be timed in ms: a clock summed from frame steps, capped at 100 ms (decisions.md #114),
// reads under half of the time that passed. Before the fix, the card below waited 1,917 to 1,970 ms for the
// failed glass, and 0 ms under the full-rate stall (m2, 2026-12-10).
const STALLED_GLASS = { liftMs: 8000, frameMs: 0 }
const SLOW_STALLED_GLASS = { liftMs: 8000, frameMs: 240 }
export const LATE_SIGNAL_MS = 2500
export const FAULTS_WITH_FAILED_GLASS = ['failed-glass', 'failed-glass-holds']

// `slow-finish` gives Glass Refract the lab's frosted glass finish in place of its manifest,
// and holds back the finish module's first load, so the glass lifts on its stand-in handle
// (surfaceMaterialSlot.ts) for that long. The module loads once per page, so only the first
// switch of a load sees it.
export const SLOW_FINISH_MS = 750
const SLOW_FINISH_FAULTS = ['slow-finish', 'slow-finish-unseen']
const SHORT_WAIT_MS = 500
// One 10 Hz frame past the bound, and the timer's slack.
const BOUND_WAIT_MS = { over: 1800, under: 2300 }
const STALLED_SWITCH_MS = STALLED_GLASS.liftMs + 2000

export const faults = {
  'late-glass': { caseId: null, description: 'the glass keeps its page copy for its first 750 ms in the scene, so the landing law must hold the card below until the glass can land' },
  'landed-first': { caseId: 'landed-first', description: 'late-glass with the landing law switched off, so the card below lands while the glass still lifts' },
  'short-landing-wait': { caseId: 'landed-first', waitStallMs: WAIT_STALL_MS, waitOverMs: WAIT_STALL_MS, description: 'the landing bound at 250 ms; the glass keeps its page copy until the submission after the card below starts waiting, and the frame that starts the wait runs 1 s, so the card lands at its bound a submission before the glass can' },
  'landed-before-lift': { caseId: 'landed-before-lift', alsoShows: ['held-on-page'], description: 'the glass enters the scene 1.5 s after mount, so the card below has landed when the glass lifts; until then the glass is on the page under it' },
  'held-on-page': { caseId: 'held-on-page', description: 'the glass never enters the scene, so it stays on the page under the card below' },
  'failed-glass': { caseId: 'landed-first', waitUnderMs: SHORT_WAIT_MS, switchMs: 4000, description: 'the glass material rejects, so the glass never lands; the card below must land at once, and it hides the glass\'s page copy where they overlap, as it would after any wait' },
  'failed-glass-holds': { caseId: 'landed-first', waitOverMs: BOUND_WAIT_MS.over, switchMs: 4000, description: 'failed-glass with the failed lift kept as a landing candidate, so the card below waits out the bound' },
  'stalled-glass': { caseId: 'landed-first', stall: STALLED_GLASS, waitOverMs: BOUND_WAIT_MS.over, waitUnderMs: BOUND_WAIT_MS.under, switchMs: STALLED_SWITCH_MS, description: 'the glass lifts for 8 s, and the card below enters 2.5 s in; it waits 2 s for the glass, then lands and hides the glass until the glass lands' },
  'lift-age-release': { caseId: 'landed-first', stall: STALLED_GLASS, waitUnderMs: SHORT_WAIT_MS, switchMs: STALLED_SWITCH_MS, description: 'stalled-glass where a lift older than the bound stops holding back the Surfaces below it, so the card below lands at once' },
  'slow-stalled-glass': { caseId: 'landed-first', stall: SLOW_STALLED_GLASS, minFrameMs: 200, waitOverMs: BOUND_WAIT_MS.over, waitUnderMs: BOUND_WAIT_MS.under + SLOW_STALLED_GLASS.frameMs, switchMs: STALLED_SWITCH_MS, description: 'stalled-glass at about 4 frames a second' },
  'slow-finish': { caseId: null, switches: 1, description: `Glass Refract draws a finish whose module loads ${SLOW_FINISH_MS} ms late; the card below must wait for the glass while it loads` },
  'slow-finish-unseen': { caseId: 'landed-first', switches: 1, description: 'slow-finish with no stand-in for the loading finish, so the glass has no material and the landing law never sees it' },
  'frame-clock-wait': { caseId: null, stall: SLOW_STALLED_GLASS, minFrameMs: 200, waitOverMs: BOUND_WAIT_MS.under, switchMs: STALLED_SWITCH_MS, description: 'slow-stalled-glass with the card below timed by the frame clock, so its 2 s wait outlasts the 8 s stall and it lands with the glass' },
}

const gpuStudioMaterials = 'apps/lab/src/scenes/gpu-studio/gpuStudioMaterials.tsx'
const glassInScene = '          <Surface\n            canvasId={canvasId}\n            inScene\n            size={[170, 120]}'
const signalInScene = '          <Surface canvasId={canvasId} inScene size={[210, 120]}>'
const liftCoverLateHook = "import { useEffect as useLiftCoverEffect, useState as useLiftCoverState } from 'react'\n" +
  'function useLiftCoverLate(ms: number) {\n' +
  '  const [on, setOn] = useLiftCoverState(false)\n' +
  '  useLiftCoverEffect(() => { const t = setTimeout(() => setOn(true), ms); return () => clearTimeout(t) }, [ms])\n' +
  '  return on\n}\n'
const liftCoverFailedGlass = "import { createManifestDriver as liftCoverDriver } from '@petepetrash/munari/gpu'\n" +
  "import { glassRefractManifest as liftCoverGlassManifest } from './materials/glassRefract.material.gen'\n" +
  'const liftCoverGlass = liftCoverDriver(liftCoverGlassManifest).factory\n' +
  'const liftCoverFailedGlass: typeof liftCoverGlass = {\n' +
  '  ...liftCoverGlass,\n' +
  '  create(renderer) {\n' +
  '    const material = liftCoverGlass.create(renderer)\n' +
  "    return { ...material, ready: Promise.reject(new Error('lift-cover failed-glass')), isReady: () => false, pipelineFor: () => null }\n" +
  '  },\n}\n'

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
        marker: '    const warmed = readinessSettled(surface.readiness) && ',
        replacement: '    const warmed = !(globalThis as any).__liftCoverStall?.(surface.id, mat) && readinessSettled(surface.readiness) && ',
        when: ({ fault }) => Boolean(faults[fault]?.stall),
      },
      {
        marker: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady()\n",
        replacement: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !(globalThis as any).__liftCoverWithhold?.(surface.id, mat)\n",
        when: ({ fault }) => FAULTS_WITH_LATE_GLASS.includes(fault) || Boolean(faults[fault]?.waitStallMs),
      },
      {
        marker: '  const cannotLand = draw.material === slot?.material && materialFailed(slot, surface.props.finishUnavailable)\n',
        replacementFor: ({ fault }) => fault === 'failed-glass-holds'
          ? '  const cannotLand = false\n'
          : "  const cannotLand = surface.crossing.phase === 'lifting' && surface.crossing.liftStartMs !== null && performance.now() - surface.crossing.liftStartMs >= 2000\n",
        when: ({ fault }) => fault === 'failed-glass-holds' || fault === 'lift-age-release',
      },
    ],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceLanding.ts',
    edits: [{
      marker: '  const order = landings.map(',
      replacement: '  return\n  const order = landings.map(',
      when: ({ fault }) => fault === 'landed-first',
    }, {
      marker: 'export const LANDING_WAIT_MS = 2000\n',
      replacement: 'export const LANDING_WAIT_MS = 250\n',
      when: ({ fault }) => fault === 'short-landing-wait',
    }, {
      marker: '    landing.wait.since ??= now\n',
      replacement: '    if (landing.wait.since === null) (globalThis as any).__liftCoverWaitStarted?.(landing.wait, (items[landing.end - 1] as any)?.__liftCoverOwner)\n' +
        '    landing.wait.since ??= now\n',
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
      marker: 'admitDraws(items, Boolean(blurEngine), bindDraw, performance.now())',
      replacement: 'admitDraws(items, Boolean(blurEngine), bindDraw, (globalThis as any).__liftCoverElapsed)',
      when: ({ fault }) => fault === 'frame-clock-wait',
    }, {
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
    }, {
      marker: '  ;(globalThis as any).__liftCoverEncoded = null\n',
      replacement: '  ;(globalThis as any).__liftCoverElapsed = host.elapsedMs\n  ;(globalThis as any).__liftCoverEncoded = null\n',
      when: ({ fault }) => fault === 'frame-clock-wait',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceModuleLoaders.ts',
    edits: [{
      marker: "  finishLoadPromise ??= import('./finishLookup').then(\n",
      replacement: `  finishLoadPromise ??= new Promise((resolve) => setTimeout(resolve, ${SLOW_FINISH_MS})).then(() => import('./finishLookup')).then(\n`,
      when: ({ fault }) => SLOW_FINISH_FAULTS.includes(fault),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceMaterialSlot.ts',
    edits: [{
      marker: "    if (!finishMod) return retainSurfaceView({ material: createLoadingFinish(finish), kind: 'finish', format: 'rgba8unorm' }, 'loading-finish')\n",
      replacement: '    if (!finishMod) return null\n',
      when: ({ fault }) => fault === 'slow-finish-unseen',
    }, {
      marker: '  const next = createSelection(params)\n',
      replacement: "  const next = createSelection(params)\n  if (!next) return shown ? retainSurfaceView(shown, 'loading-finish') : null\n",
      when: ({ fault }) => fault === 'slow-finish-unseen',
    }],
  },
  {
    probe: 'lift-cover',
    file: gpuStudioMaterials,
    prefixFor: ({ fault }) => (fault === 'landed-before-lift' || faults[fault]?.stall ? liftCoverLateHook : '') +
      (FAULTS_WITH_FAILED_GLASS.includes(fault) ? liftCoverFailedGlass : ''),
    edits: [{
      marker: glassInScene,
      replacementFor: ({ fault }) => glassInScene.replace('inScene', fault === 'held-on-page' ? 'inScene={false}' : 'inScene={useLiftCoverLate(1500)}'),
      when: ({ fault }) => fault === 'landed-before-lift' || fault === 'held-on-page',
    }, {
      marker: signalInScene,
      replacement: signalInScene.replace('inScene', `inScene={useLiftCoverLate(${LATE_SIGNAL_MS})}`),
      when: ({ fault }) => Boolean(faults[fault]?.stall),
    }, {
      marker: '            material={glassRefractManifest}\n',
      replacement: '            materialFactory={liftCoverFailedGlass}\n',
      when: ({ fault }) => FAULTS_WITH_FAILED_GLASS.includes(fault),
    }, {
      // A later spread wins over the attributes before it, so the glass draws the finish alone.
      marker: '            onFrame={handleGlassFrame}\n',
      replacement: '            onFrame={handleGlassFrame}\n            {...{ material: undefined, uniforms: undefined, finish: GLASS_FINISH }}\n',
      when: ({ fault }) => SLOW_FINISH_FAULTS.includes(fault),
    }],
  },
]
