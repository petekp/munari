// lift-cover source patches — the per-frame recorder every run serves, and the edits that
// make each fault in faults.mjs. sourcePatches.test.ts checks each marker against its file.
//
// The recorder tags each draw item with the Surface that pushed it, keeps the
// renderer's encoded draws and whether each wrote color, and hands every
// submission to the page's `__liftCoverFrame` (pageRecorder.mjs). It also times
// the landing law on each submission that has landings, and tells the page recorder
// when the law starts to withhold a Surface, so the recorder can time each wait.
// On the R3F entry it hands each Surface mesh draw, and each canvas draw, to
// rootRecorder.mjs.

import { FAULTS_WITH_FAILED_GLASS, LANDING_WAIT_MS, LATE_SIGNAL_MS, REVEAL_SIGNAL_MS, SLOW_FINISH_FAULTS, faults } from './faults.mjs'
import { ROOT_SLOW_FINISH_FAULTS } from './rootFaults.mjs'

const gpuStudioMaterials = 'apps/lab/src/scenes/gpu-studio/gpuStudioMaterials.tsx'
const glassInScene = '          <Surface\n            canvasId={canvasId}\n            inScene\n            size={[170, 120]}'
const signalInScene = '          <Surface canvasId={canvasId} inScene size={[210, 120]}>'
const signalOpen = '        <div className="gpu-backdrop-back">\n'
const signalClose = '          </Surface>\n        </div>\n        <div className="gpu-backdrop-front">\n'
const liftCoverReveal = "import { SurfaceReveal as LiftCoverReveal } from '@petepetrash/munari/gpu'\n"
const glassTitle = '              <strong>Glass Refract</strong>\n'
const glassFrame = '    const off = glassOffsetRef.current\n'
const warmedLine = '    const warmed = readinessSettled(surface.readiness) && (mat ? mat.isReady() && padReady(surface, mat, tex) : true) && tex.uploaded() && shadowReady && samplesShown\n'
const offCanvasCull ='  return !(surface.pageHeld && landingPageBox(pageRect, viewport))\n'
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

export { faults }

export const sourcePatches = [
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
    edits: [{
      marker: '      const writing = store.canvasPresents() && (store.canvasHearsPointer() || rasterReady) && !landing.drawWriteFree\n',
      replacement: '      const writing = store.canvasPresents() && (store.canvasHearsPointer() || rasterReady) && !landing.drawWriteFree\n      ;(globalThis as any).__liftCoverRootDraw?.(store, this, _cam, writing, () => pageBoxOf(part))\n',
    }, {
      marker: '  const paintReady = () => !!runtime&&paintFillsStore(runtime.currentPaint(),runtime.source.rasterScale(),runtime.source.canvas)\n',
      replacement: '  const paintReady = () => !!runtime&&paintFillsStore(runtime.currentPaint(),runtime.source.rasterScale(),runtime.source.canvas)&&!(globalThis as any).__liftCoverRootWithhold?.(store, invalidate, () => pageBoxOf(part))\n',
      when: ({ fault }) => Boolean(faults[fault]?.rootHold),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/surfaceHostBridge.tsx',
    edits: [{
      marker: '          drawReport.drew(compiler.holding())\n',
      replacement: '          drawReport.drew(compiler.holding())\n          ;(globalThis as any).__liftCoverRootFrame?.(gl.domElement)\n',
    }, {
      marker: '      withholdMeshLandings(host.landings(), host.pageHolds(), scene, camera, gl.domElement, performance.now(), authored)\n',
      replacementFor: ({ fault }) => faults[fault]?.rootHold?.unseen
        ? '      // lift-cover: the landing pass is off\n'
        : `      ;(globalThis as any).__liftCoverRootHeld?.(host.pageHolds()); const liftCoverWaits = host.landings().map((landing) => [landing, landing.waitSince]); const liftCoverStart = performance.now(); withholdMeshLandings(host.landings(), ${faults[fault]?.dropsPageHolds ? '[]' : 'host.pageHolds()'}, scene, camera, gl.domElement, liftCoverStart, authored); (globalThis as any).__liftCoverLawMs?.push(performance.now() - liftCoverStart); (globalThis as any).__liftCoverRootWaits?.(liftCoverWaits, liftCoverStart)\n`,
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/primitives/surface/finishLoader.tsx',
    edits: [{
      marker: "  request = Promise.all([import('./SurfaceFinishMaterial'), import('./finishRig')]).then(\n",
      replacement: "  request = (globalThis as any).__liftCoverFinishGate().then(() => Promise.all([import('./SurfaceFinishMaterial'), import('./finishRig')])).then(\n",
      when: ({ fault }) => ROOT_SLOW_FINISH_FAULTS.includes(fault),
    }, {
      marker: '  return <primitive object={material} attach="material" />\n',
      replacement: '  return null\n',
      when: ({ fault }) => fault === 'root-slow-finish-unseen',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    edits: [{
      marker: '      pageEl: () => surface.props.pageEl,\n      size: () => surface.props.size,\n',
      replacement: '      pageEl: () => surface.props.pageEl,\n      liftCoverState: () => surface,\n      size: () => surface.props.size,\n',
    }, {
      marker: '    mounted: true,\n',
      replacement: '    mounted: true,\n    liftCoverListed: (globalThis as any).__liftCoverListed?.(() => surface),\n',
    }, {
      marker: '      return surface.inScene && !(drawInScene && materialFailed(surface.gpu.materialSlot, finishUnavailable))\n',
      replacement: '      void drawInScene; void finishUnavailable\n      return surface.inScene\n',
      when: ({ fault }) => fault === 'failed-glass-holds',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    edits: [
      {
        marker: '  const section = surface.props.member?.collect(frame.items, firstItem, cardItem)\n',
        replacement: '  for (let i = firstItem; i < frame.items.length; i++) (frame.items[i] as any).__liftCoverOwner = surface.id\n' +
          '  ;(cardItem as any).__liftCoverCard = true\n' +
          '  const section = surface.props.member?.collect(frame.items, firstItem, cardItem)\n',
      },
      {
        marker: warmedLine,
        replacement: warmedLine.replace('const warmed =', 'const liftCoverWarmed =') +
          '    const warmed = !(globalThis as any).__liftCoverStall?.(surface.id, mat, liftCoverWarmed) && liftCoverWarmed\n',
        when: ({ fault }) => Boolean(faults[fault]?.stall || faults[fault]?.hold?.offscreen),
      },
      {
        marker: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !heldOffCanvas\n",
        replacement: "  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !heldOffCanvas && !(globalThis as any).__liftCoverWithhold?.(surface.id, mat)\n",
        when: ({ fault }) => Boolean(faults[fault]?.hold || faults[fault]?.waitStallMs),
      },
      {
        marker: offCanvasCull,
        replacement: '  surface.landingWait.since = null\n  return true\n',
        when: ({ fault }) => fault === 'offscreen-glass-unseen',
      },
      {
        marker: '  const { frame, surface } = tick\n  if (!surface.pageHeld) {\n',
        replacement: `  const { frame, surface } = tick\n  if (!surface.pageHeld || (surface.crossing.phase === 'lifting' && surface.crossing.liftStartMs !== null && performance.now() - surface.crossing.liftStartMs >= ${LANDING_WAIT_MS})) {\n`,
        when: ({ fault }) => fault === 'lift-age-release',
      },
    ],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/gpuEngine.ts',
    edits: [{
      marker: '    recordPageHolds(frame.items, holds.filter(({ hold }) => hold.holding()), frame.viewport)\n',
      replacementFor: ({ fault }) => fault === 'late-video-glass-unseen'
        ? '    // lift-cover: page holds are off\n'
        : '    recordPageHolds(frame.items, holds.filter(({ hold }) => hold.holding() && !hold.section()), frame.viewport)\n',
      when: ({ fault }) => fault === 'late-video-glass-unseen' || fault === 'reveal-video-glass-unseen',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/core/src/transfer/landing.ts',
    edits: [{
      marker: `export const LANDING_WAIT_MS = ${LANDING_WAIT_MS}\n`,
      replacement: 'export const LANDING_WAIT_MS = 250\n',
      when: ({ fault }) => fault === 'short-landing-wait',
    }, {
      marker: '  const lands = candidates.map(c => groupReady(candidates, c))\n',
      replacement: '  const lands = candidates.map(c => c.canLand)\n',
      when: ({ fault }) => fault === 'root-split-unseen',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceLanding.ts',
    edits: [{
      marker: '  const order = landings.map(',
      replacement: '  return heldSections\n  const order = landings.map(',
      when: ({ fault }) => fault === 'landed-first',
    }, {
      marker: "  return admission === 'ready' || admission === 'released'\n",
      replacement: '  return false\n',
      when: ({ fault }) => fault === 'reveal-signal-unseen',
    }, {
      marker: '    if (!landingGroupUnready(candidates, candidate)) landing.wait.since ??= now\n',
      replacement: '    if (landing.wait.since === null && !landingGroupUnready(candidates, candidate)) (globalThis as any).__liftCoverWaitStarted?.(landing.wait, (items[landing.end - 1] as any)?.__liftCoverOwner)\n' +
        '    if (!landingGroupUnready(candidates, candidate)) landing.wait.since ??= now\n    ;(globalThis as any).__liftCoverHeld?.(landing.wait)\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/webgpuDraws.ts',
    edits: [{
      marker: '  const heldSections = items.landings ? withholdLandings(items, items.landings, withheld, prepare, landingOrder(items), now, admissions) : new Set()\n',
      replacement: '  const liftCoverStart = performance.now()\n' +
        '  const heldSections = items.landings ? withholdLandings(items, items.landings, withheld, prepare, landingOrder(items), now, admissions) : new Set()\n' +
        '  if (items.landings) (globalThis as any).__liftCoverLawMs?.push(performance.now() - liftCoverStart)\n',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/webgpu.ts',
    edits: [{
      marker: 'admitDraws(items, Boolean(blurEngine), bindDraw, performance.now())',
      replacement: 'admitDraws(items, Boolean(blurEngine), bindDraw, (globalThis as any).__liftCoverLawNow = performance.now())',
    }, {
      marker: '(globalThis as any).__liftCoverLawNow = performance.now())',
      replacement: '((globalThis as any).__liftCoverLawNow = performance.now(), (globalThis as any).__liftCoverElapsed))',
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
      marker: '  renderer.render(frame.items, uniforms, () => internal?.frameSubmitted())\n',
      replacement: '  ;(globalThis as any).__liftCoverEncoded = null\n  renderer.render(frame.items, uniforms, () => internal?.frameSubmitted())\n' +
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
      replacementFor: ({ fault }) => faults[fault]?.failedFinish
        ? "  finishLoadPromise ??= Promise.reject(new Error('lift-cover failed-finish')).then(\n"
        : "  finishLoadPromise ??= (globalThis as any).__liftCoverFinishGate().then(() => import('./finishLookup')).then(\n",
      when: ({ fault }) => SLOW_FINISH_FAULTS.includes(fault) || Boolean(faults[fault]?.failedFinish),
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    edits: [{
      marker: '      !materialFailed(surface.gpu.materialSlot, props.finishUnavailable)\n',
      replacement: '      true\n',
      when: ({ fault }) => fault === 'failed-finish-video-glass-holds',
    }],
  },
  {
    probe: 'lift-cover',
    file: 'packages/react/src/gpu/surfaceLanding.ts',
    edits: [{
      marker: '  const { shown } = viewport\n',
      replacement: '  const shown = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }\n',
      when: ({ fault }) => fault === 'fold-video-glass-unseen',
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
    prefixFor: ({ fault }) => (fault === 'landed-before-lift' || faults[fault]?.stall || faults[fault]?.video?.lateMs ? liftCoverLateHook : '') +
      (FAULTS_WITH_FAILED_GLASS.includes(fault) ? liftCoverFailedGlass : '') +
      (faults[fault]?.video ? "import liftCoverFilm from '../genie/film.mp4'\n" : '') +
      (faults[fault]?.reveal ? liftCoverReveal : ''),
    edits: [{
      marker: glassInScene,
      replacementFor: ({ fault }) => glassInScene.replace('inScene', fault === 'held-on-page' ? 'inScene={false}' : 'inScene={useLiftCoverLate(1500)}'),
      when: ({ fault }) => fault === 'landed-before-lift' || fault === 'held-on-page',
    }, {
      marker: signalInScene,
      replacement: signalInScene.replace('inScene', `inScene={useLiftCoverLate(${LATE_SIGNAL_MS})}`),
      when: ({ fault }) => Boolean(faults[fault]?.stall) && !faults[fault]?.reveal,
    }, {
      marker: signalOpen,
      replacement: `        <div className="gpu-backdrop-back">\n          {useLiftCoverLate(${REVEAL_SIGNAL_MS}) && <LiftCoverReveal>\n`,
      when: ({ fault }) => Boolean(faults[fault]?.reveal),
    }, {
      marker: signalClose,
      replacement: '          </Surface>\n          </LiftCoverReveal>}\n        </div>\n        <div className="gpu-backdrop-front">\n',
      when: ({ fault }) => Boolean(faults[fault]?.reveal),
    }, {
      marker: '            material={glassRefractManifest}\n',
      replacement: '            materialFactory={liftCoverFailedGlass}\n',
      when: ({ fault }) => FAULTS_WITH_FAILED_GLASS.includes(fault),
    }, {
      // A later spread wins over the attributes before it, so the glass draws the finish alone.
      marker: '            onFrame={handleGlassFrame}\n',
      replacement: '            onFrame={handleGlassFrame}\n            {...{ material: undefined, uniforms: undefined, finish: GLASS_FINISH }}\n',
      when: ({ fault }) => SLOW_FINISH_FAULTS.includes(fault) || Boolean(faults[fault]?.failedFinish),
    }, {
      marker: glassFrame,
      // `true` claims the next frame, so the glass comes back on the canvas once the hold ends.
      replacement: '    if ((globalThis as any).__liftCoverOffscreen?.(ctx.phase)) {\n' +
        '      ctx.setPose({ ...ctx.basePose, x: ctx.basePose.x + 4000 })\n      return true\n    }\n' + glassFrame,
      when: ({ fault }) => Boolean(faults[fault]?.hold?.offscreen),
    }, {
      marker: glassTitle,
      replacementFor: ({ fault }) => {
        const lateMs = faults[fault]?.video?.lateMs
        const src = lateMs ? `useLiftCoverLate(${lateMs}) ? liftCoverFilm : undefined` : 'liftCoverFilm'
        return glassTitle + `              <video src={${src}} muted playsInline preload="auto" style={{ width: 48, height: 27 }} />\n`
      },
      when: ({ fault }) => Boolean(faults[fault]?.video),
    }],
  },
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
