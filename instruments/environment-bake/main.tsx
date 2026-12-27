// Environment bake — the page run.mjs drives, one mode per load. Each mode
// mounts useBakedEnvironment in a SurfaceCanvas under <Loading> and records
// what the canvas did into window.__environmentBake; environmentBakeAtlas.ts
// bakes on a renderer of its own.
//
// Ownership: the mode modules record; run.mjs judges.

import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { Loading, SurfaceCanvas } from '@petepetrash/munari'
import { createRecord } from './environmentBakeHarness'
import { FrameOrder, LiveRate, LiveRest, LiveThrow } from './environmentBakeLive'
import { LiveGpu } from './environmentBakeLiveGpu'
import { AfterLoad, DrawnFirst, Released, Reveal, Siblings, StrictOrPlain, Swap } from './environmentBakeClaims'
import { Pipelines, TextureVariants } from './environmentBakePipelines'
import { runAtlasMode } from './environmentBakeAtlas'

const query = new URLSearchParams(location.search)
const mode = query.get('mode') ?? 'live-rate'
const variant = query.get('variant') ?? ''
const record = createRecord(variant ? `${mode}:${variant}` : mode)

let loadedAt: number | null = null
const loaded = () => loadedAt
const onLoadedRef = { current: () => {} }

const warn = console.warn.bind(console)
// Only munari's own warnings: three and R3F warn about their own deprecations.
console.warn = (...args: Parameters<typeof console.warn>) => {
  const message = args.map(String).join(' ')
  if (message.startsWith('[munari]')) record.events.push({ k: 'warn', message })
  warn(...args)
}

function scene(): ReactNode {
  switch (mode) {
    case 'live-rate': return <LiveRate record={record} rate={Number(variant || 20)} loaded={loaded} />
    case 'live-rest': return <LiveRest record={record} loaded={loaded} />
    case 'live-throw': return <LiveThrow record={record} loaded={loaded} />
    case 'live-gpu': return <LiveGpu record={record} loaded={loaded} />
    case 'frame-order': return <FrameOrder record={record} variant={variant} loaded={loaded} />
    case 'swap': return <Swap record={record} />
    case 'drawn-first': return <DrawnFirst record={record} />
    case 'siblings': return <Siblings record={record} variant={variant} />
    case 'strict': return <StrictOrPlain record={record} strict />
    case 'plain': return <StrictOrPlain record={record} strict={false} />
    case 'released': return <Released record={record} />
    case 'reveal': return <Reveal record={record} onLoadedRef={onLoadedRef} />
    case 'after-load': return <AfterLoad record={record} loadedAt={loaded} />
    case 'pipelines': return <Pipelines record={record} variant={variant} loaded={loaded} />
    case 'variants': return <TextureVariants record={record} />
    default: throw new Error(`unknown mode ${mode}`)
  }
}

const demand = mode === 'live-rest' || mode === 'live-throw'
const root = document.getElementById('root')
if (!root) throw new Error('#root missing')
if (mode === 'atlas') {
  void runAtlasMode(record, variant)
} else {
  createRoot(root).render(
    <Loading onLoaded={() => {
      record.events.push({ k: 'onLoaded', t: performance.now() })
      loadedAt ??= performance.now()
      onLoadedRef.current()
    }}>
      <SurfaceCanvas id="environment-bake" frameloop={demand ? 'demand' : 'always'} softwareRendering="allow" dpr={1} camera={{ position: [0, 0, 3], fov: 75 }} gl={{ alpha: false, antialias: false, forceWebGL: variant === 'webgl' }}>
        {scene()}
      </SurfaceCanvas>
    </Loading>,
  )
}
