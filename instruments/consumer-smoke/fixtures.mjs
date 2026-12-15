// Clean-room consumer fixture writers for `instruments/consumer-smoke/`.
//
// Each fixture writes an isolated external Vite + React 19 + TypeScript project
// consuming only packed `@petepetrash/munari` and `@petepetrash/munari-cli`
// tarballs — zero workspace aliases or symlinks.
//
// Ownership: `instruments/consumer-smoke/` test fixtures.

import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

export function writeViteScaffold(dir, title) {
  mkdirSync(path.join(dir, 'src'), { recursive: true })
  writeJson(path.join(dir, 'tsconfig.json'), {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: true,
      noEmit: true,
      types: ['vite/client'],
    },
    include: ['src'],
  })
  writeFileSync(
    path.join(dir, 'vite.config.ts'),
    `import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\nexport default defineConfig({ plugins: [react()] })\n`,
    'utf8',
  )
  writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>${title}</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>
`,
    'utf8',
  )
}

export function writeS1App(dir) {
  writeViteScaffold(dir, 'Munari GPU Consumer Smoke')
  writeFileSync(
    path.join(dir, 'src/catalogBarrel.ts'),
    `export { flightCardManifest } from './materials/flightCard.material.gen'
export { fisheyeLensManifest } from './materials/fisheyeLens.material.gen'
export { foilManifest } from './materials/foil.material.gen'
export { vignetteManifest } from './materials/vignette.material.gen'
export { bleedGlowManifest } from './materials/bleedGlow.material.gen'
export { tiltShadowManifest } from './materials/tiltShadow.material.gen'
export { glassRefractManifest } from './compiled-only/glassRefract.material.gen'
export { lacquerLtcManifest } from './materials/lacquerLtc.material.gen'
export { finishOpaqueManifest } from './materials/finishOpaque.material.gen'
export { finishLayeredManifest } from './materials/finishLayered.material.gen'
export { finishTransmissiveManifest } from './materials/finishTransmissive.material.gen'
export { veilBandManifest } from './materials/veilBand.material.gen'
export { selectionBeadManifest } from './materials/selectionBead.material.gen'
export { suckCopyManifest } from './materials/suckCopy.material.gen'
export { finishes } from './munari/finishes/finishes'
export { composeBehaviors, createLiftBehavior } from './munari/behaviors/compose'
export { customRimManifest } from './materials/customRim.material.gen'
export { customWaveManifest } from './materials/customWave.material.gen'
export { customCoatManifest } from './materials/customCoat.material.gen'
`,
    'utf8',
  )
  writeFileSync(
    path.join(dir, 'src/App.tsx'),
    `import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Surface,
  SurfaceCanvas,
  createPageTarget,
  createSurfaceLight,
  getGpuHostStats,
  requestGpuFrame,
  settleGpuFrames,
  stepGpuFrame,
  supportsCapture,
  useCaptureSupport,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import {
  composeBehaviors,
  createLiftBehavior,
  customCoatManifest,
  customRimManifest,
  customWaveManifest,
  finishes,
  foilManifest,
} from './catalogBarrel'

const keyLight = createSurfaceLight({ x: 180, y: 120, z: 900, follow: 'pointer' })

export function App() {
  const supported = useCaptureSupport()
  const [inScene, setInScene] = useState(false)
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [route, setRoute] = useState<'relay' | 'auto'>('relay')
  const [clicks, setClicks] = useState(0)
  const [text, setText] = useState('')
  const target = useMemo(() => createPageTarget(), [])
  const lift = useMemo(() => createLiftBehavior({ lifted: { x: 0, y: 0, z: 48, rx: 0, ry: 0 } }), [])
  const manualPos = useRef(0)

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<{ strength: number; tint: [number, number, number] }>) => {
      lift.setLifted(inScene)
      ctx.setUniforms({ strength: inScene ? 0.8 : 0.2, tint: [1, 0.98, 0.95] })
      return composeBehaviors(lift.behavior)(ctx)
    },
    [inScene, lift],
  )

  useEffect(() => {
    const w = window as unknown as { __consumerProbe?: Record<string, unknown> }
    w.__consumerProbe = {
      supportsCapture,
      useCaptureSupportReady: typeof useCaptureSupport,
      getStats: () => getGpuHostStats('main'),
      getPresentation: () => presentation,
      getManualPos: () => manualPos.current,
      stepManual: (dtMs: number) => stepGpuFrame('manual', dtMs),
      settleManual: () => settleGpuFrames('manual', { dtMs: 16, maxSteps: 60 }),
      requestMain: () => requestGpuFrame('main'),
      toggleRoute: () => setRoute((r) => (r === 'relay' ? 'auto' : 'relay')),
      manifestsCount: [foilManifest, customRimManifest, customWaveManifest, customCoatManifest].length,
      finishColor: finishes['lacquer-crimson'].color,
    }
    return () => { delete w.__consumerProbe }
  }, [presentation])

  return (
    <div style={{ minHeight: '100vh', background: '#f4f1ea', padding: 48, fontFamily: 'system-ui' }}>
      <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
        <button data-testid="toggle-scene" type="button" onClick={() => setInScene((v) => !v)}>
          {inScene ? 'Land' : 'Lift'}
        </button>
        <button data-testid="toggle-route" type="button" onClick={() => setRoute((r) => (r === 'relay' ? 'auto' : 'relay'))}>
          Route: {route}
        </button>
        <span data-testid="clicks">{clicks}</span>
        <span data-testid="presentation">{presentation}</span>
      </div>

      <span data-testid="hook-supported">{supported ? 'yes' : 'no'}</span>
      <div
        data-testid="target"
        ref={target.ref}
        style={{ width: 320, height: 180, marginLeft: 40, borderRadius: 14 }}
      />

      <Surface
        canvasId="main"
        exclusive
        target={target}
        inScene={inScene}
        shadow={{ opacity: 0.25, blur: 10, elevationScale: 0.3 }}
        material={customRimManifest}
        pointerRoute={route}
        onFrame={onFrame}
        onPresentationChange={setPresentation}
      >
        <div
          data-testid="card"
          style={{
            width: 320,
            height: 180,
            background: '#ffffff',
            borderRadius: 14,
            padding: 16,
            boxSizing: 'border-box',
            border: '1px solid #d7d2c8',
          }}
        >
          <input
            data-testid="card-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Retained state"
          />
          <button data-testid="card-btn" type="button" onClick={() => setClicks((c) => c + 1)}>
            Tap ({clicks})
          </button>
        </div>
      </Surface>

      <SurfaceCanvas
        id="main"
        frameloop="demand"
        pointerMode="surfaces"
        softwareRendering="allow"
        lighting={{ key: keyLight }}
        style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
      />

      <div style={{ position: 'relative', width: 80, height: 80, opacity: 0, pointerEvents: 'none' }}>
        <SurfaceCanvas id="manual" frameloop="manual" softwareRendering="allow" style={{ width: 80, height: 80 }}>
          <Surface
            inScene
            onFrame={(ctx) => {
              manualPos.current = Math.min(20, ctx.elapsedMs * 0.1)
              ctx.setPose({ ...ctx.basePose, x: ctx.basePose.x + manualPos.current })
              return ctx.elapsedMs < 80
            }}
          >
            <div style={{ width: 60, height: 40, background: '#111827' }} />
          </Surface>
        </SurfaceCanvas>
      </div>
    </div>
  )
}
`,
    'utf8',
  )
  writeFileSync(
    path.join(dir, 'src/main.tsx'),
    `import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { App } from './App'

const rootEl = document.getElementById('root')!
const tree = (
  <StrictMode>
    <App />
  </StrictMode>
)
if (rootEl.childElementCount > 0) {
  const errs: string[] = []
  ;(window as unknown as { __hydrationErrors?: string[] }).__hydrationErrors = errs
  hydrateRoot(rootEl, tree, {
    onRecoverableError(err) {
      errs.push(String(err))
    },
  })
} else {
  createRoot(rootEl).render(tree)
}
`,
    'utf8',
  )
}

export function writeNodenextProbe(dir) {
  const probePath = path.join(dir, 'probe-nodenext.mts')
  const tsconfigPath = path.join(dir, 'tsconfig.nodenext.json')
  writeFileSync(
    probePath,
    `import { createPageTarget, type SurfaceProps } from '@petepetrash/munari/gpu'
import { defineGpuMaterial } from '@petepetrash/munari-cli/author'
export const checkTypes: Pick<SurfaceProps, 'pointerRoute' | 'target'> = {
  pointerRoute: 'auto',
  target: createPageTarget(),
}
export { defineGpuMaterial }
`,
    'utf8',
  )
  writeJson(tsconfigPath, {
    compilerOptions: {
      target: 'ES2022',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      strict: true,
      skipLibCheck: true,
      noEmit: true,
    },
    files: ['probe-nodenext.mts'],
  })
  return tsconfigPath
}

export function writeS4App(dir) {
  writeViteScaffold(dir, 'Munari Three + R3F Coexistence')
  writeFileSync(
    path.join(dir, 'src/App.tsx'),
    `import { useId, useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, useCaptureSupport, type SurfaceFinish, type SurfacePresentation } from '@petepetrash/munari'
import { SURFACE_ANCHOR_ATTRIBUTE } from '@petepetrash/munari/advanced'
import { Surface as GpuSurface, SurfaceCanvas as GpuCanvas } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import { finishes } from './munari/finishes/finishes'
import { SdfGlassPanel } from './munari/glass/glassSdf'
import { FocusOrbitRig } from './munari/focus-orbit/FocusOrbitRig'

const keyLight = createSurfaceLight({ follow: 'pointer' })
const lacquer: SurfaceFinish = { color: '#8c1022', roughness: 0.3, coat: { amount: 1, roughness: 0.02 } }

export function App() {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const [inScene, setInScene] = useState(false)
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  return (
    <main style={{ position: 'relative', minHeight: 400, padding: 32 }} data-finish={finishes['ceramic-celadon'].color} {...{ [SURFACE_ANCHOR_ATTRIBUTE]: 'root' }}>
      {supported && (
        <SurfaceCanvas id={canvasId} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" lighting={{ key: keyLight }} style={{ position: 'absolute', inset: 0 }}>
          <FocusOrbitRig home={{ position: [0, 0, 5], target: [0, 0, 0] }} />
          <SdfGlassPanel label="g" width={200} height={100} px={100} position={[0, 0, 0]} content={<div>glass</div>} />
        </SurfaceCanvas>
      )}
      <Surface canvasId={canvasId} inScene={inScene} finish={lacquer} onPresentationChange={setPresentation}>
        <button type="button" data-testid="toggle-three" style={{ width: 240, height: 100, appearance: 'none', background: 'transparent', border: 'none', color: '#111' }} onClick={() => setInScene((v) => !v)}>
          Toggle Three
        </button>
      </Surface>
      <span data-testid="supported">{supported ? 'yes' : 'no'}</span>
      <span data-testid="presentation">{String(presentation)}</span>
      <div style={{ display: 'none' }}>
        <GpuCanvas id="coexist" softwareRendering="allow"><GpuSurface inScene={false}><div /></GpuSurface></GpuCanvas>
      </div>
    </main>
  )
}
`,
    'utf8',
  )
  writeFileSync(
    path.join(dir, 'src/main.tsx'),
    `import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { App } from './App'

const rootEl = document.getElementById('root')!
const tree = (
  <StrictMode>
    <App />
  </StrictMode>
)
if (rootEl.childElementCount > 0) {
  const errs: string[] = []
  ;(window as unknown as { __hydrationErrors?: string[] }).__hydrationErrors = errs
  hydrateRoot(rootEl, tree, {
    onRecoverableError(err) {
      errs.push(String(err))
    },
  })
} else {
  createRoot(rootEl).render(tree)
}
`,
    'utf8',
  )
}

export function writeStrictGpuDtsApp(dir) {
  mkdirSync(path.join(dir, 'src'), { recursive: true })
  writeJson(path.join(dir, 'tsconfig.json'), {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: false,
      noEmit: true,
      types: ['react', 'react-dom', '@webgpu/types'],
    },
    include: ['src'],
  })
  writeFileSync(
    path.join(dir, 'src/entry.tsx'),
    `import {
  Surface,
  SurfaceCanvas,
  createPageTarget,
  createSurfaceLight,
  supportsCapture,
  useCaptureSupport,
  type MaterialManifest,
} from '@petepetrash/munari/gpu'
import { finishes, inks } from './munari/finishes/finishes'
import { composeBehaviors, createLiftBehavior } from './munari/behaviors/compose'
import { foilManifest, type FoilUniforms } from './materials/foil.material.gen'
import { lacquerLtcManifest } from './materials/lacquerLtc.material.gen'

const manifest: MaterialManifest<FoilUniforms> = foilManifest
const light = createSurfaceLight({ follow: 'pointer' })

export function StrictProbe() {
  const supported = useCaptureSupport()
  const target = createPageTarget()
  const lift = createLiftBehavior({})
  return (
    <SurfaceCanvas softwareRendering="allow" lighting={{ key: light }}>
      <Surface
        exclusive
        target={target}
        inScene={supported && supportsCapture()}
        material={manifest}
        pointerRoute="auto"
        onFrame={composeBehaviors(lift.behavior)}
      >
        <div
          style={{
            background: finishes['lacquer-crimson'].color ?? undefined,
            color: inks['lacquer-crimson'].ink,
          }}
        >
          {lacquerLtcManifest.name}
        </div>
      </Surface>
    </SurfaceCanvas>
  )
}
`,
    'utf8',
  )
}

export function writeS5App(dir) {
  writeViteScaffold(dir, 'Munari snapDOM Fallback')
  writeFileSync(
    path.join(dir, 'src/App.tsx'),
    `import { useMemo, useState } from 'react'
import { Surface, SurfaceCanvas, createPageTarget, supportsCapture, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()

export function App() {
  const [inScene, setInScene] = useState(false)
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [clicks, setClicks] = useState(0)
  const [text, setText] = useState('')
  const target = useMemo(() => createPageTarget(), [])
  ;(window as unknown as { __snapProbe?: unknown }).__snapProbe = {
    supportsCapture,
    getPresentation: () => presentation,
  }
  return (
    <div style={{ minHeight: '100vh', background: '#f4f1ea', padding: 48 }}>
      <button data-testid="toggle-scene" type="button" onClick={() => setInScene((v) => !v)}>
        {inScene ? 'Land' : 'Lift'}
      </button>
      <div ref={target.ref} style={{ width: 280, height: 140 }} />
      <Surface
        canvasId="snap"
        exclusive
        target={target}
        inScene={inScene}
        onPresentationChange={setPresentation}
      >
        <div style={{ width: 280, height: 140, background: '#1e3a8a', color: '#fff', padding: 16 }}>
          <input data-testid="card-input" value={text} onChange={(e) => setText(e.target.value)} />
          <button data-testid="card-btn" type="button" onClick={() => setClicks((c) => c + 1)}>
            Tap {clicks}
          </button>
        </div>
      </Surface>
      <SurfaceCanvas id="snap" frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }} />
    </div>
  )
}
`,
    'utf8',
  )
  writeFileSync(
    path.join(dir, 'src/main.tsx'),
    `import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { App } from './App'

const rootEl = document.getElementById('root')!
const tree = (
  <StrictMode>
    <App />
  </StrictMode>
)
if (rootEl.childElementCount > 0) {
  const errs: string[] = []
  ;(window as unknown as { __hydrationErrors?: string[] }).__hydrationErrors = errs
  hydrateRoot(rootEl, tree, {
    onRecoverableError(err) {
      errs.push(String(err))
    },
  })
} else {
  createRoot(rootEl).render(tree)
}
`,
    'utf8',
  )
}
