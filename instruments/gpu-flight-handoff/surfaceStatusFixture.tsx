import { startTransition, Suspense, use, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  createManifestDriver, formatSurfaceStatusReason, paintStats, stepGpuFrame, Surface, SurfaceCanvas,
  unlitSurfaceManifest, type SurfacePresentation, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const id = 'status'
const kind = new URLSearchParams(location.search).get('kind')
const film = new URL('../../apps/lab/src/scenes/genie/film.mp4', import.meta.url)
if (kind === 'status-video-cors') film.hostname = 'localhost'
if (kind === 'status-snapdom') enableSnapdomCapture({ always: true })

const proof = {
  ready: false,
  request(_next: boolean) {},
  requestSceneOnly(_next: boolean) {},
  replace() {},
  rejectMaterial() {},
  step: () => stepGpuFrame(id),
  sources: () => paintStats().length,
  format: formatSurfaceStatusReason,
}
Object.assign(window, { surfaceStatusProof: proof })

interface StatusObservations {
  form: SurfaceStatus[]
  video: SurfaceStatus[]
  missing: SurfaceStatus[]
  offscreen: SurfaceStatus[]
  sourceOnly: SurfaceStatus[]
  legacy: SurfacePresentation[]
  sceneOnly: SurfaceStatus[]
  sceneOnlyLegacy: SurfacePresentation[]
}

function StatusFixture() {
  const [inScene, request] = useState(false)
  const [sceneOnlyInScene, requestSceneOnly] = useState(false)
  const [observations] = useState<StatusObservations>(() => ({
    form: [], video: [], missing: [], offscreen: [], sourceOnly: [], legacy: [], sceneOnly: [], sceneOnlyLegacy: [],
  }))
  Object.assign(window, { observedSurfaceStatus: observations })
  proof.request = request
  proof.requestSceneOnly = requestSceneOnly
  return (
    <div data-requested={inScene} style={{ margin: 32 }}>
      <form id="form-owner" />
      <Surface canvasId={id} size={[192, 44]} inScene={inScene}
        onStatusChange={status => observations.form.push(status)} onPresentationChange={value => observations.legacy.push(value)}>
        <input id="target" aria-label="Note" form="form-owner" />
      </Surface>
      <Surface canvasId={id} size={[192, 100]} inScene={inScene} onStatusChange={status => observations.video.push(status)}>
        <video controls width={160} height={90} />
      </Surface>
      <Surface canvasId="missing-canvas" size={[192, 44]} inScene={inScene} onStatusChange={status => observations.missing.push(status)}>
        <div>Missing renderer</div>
      </Surface>
      <Surface canvasId={id} inScene={false} exclusive={false} onStatusChange={status => observations.sourceOnly.push(status)}>
        <div>Scene only</div>
      </Surface>
      <Surface canvasId={id} size={[192, 44]} inScene={sceneOnlyInScene} exclusive={false}
        onStatusChange={status => observations.sceneOnly.push(status)} onPresentationChange={value => observations.sceneOnlyLegacy.push(value)}>
        <div>Drawn only in the scene</div>
      </Surface>
      <Surface canvasId={id} size={[192, 44]} inScene={inScene}><iframe title="Native preview" /></Surface>
      <div style={{ position: 'absolute', top: 5_000 }}>
        <Surface canvasId={id} size={[192, 44]} inScene={inScene} onStatusChange={status => observations.offscreen.push(status)}>
          <div>Offscreen</div>
        </Surface>
      </div>
      <SurfaceCanvas id={id} frameloop="manual" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        onReady={() => { proof.ready = true }} />
    </div>
  )
}

const normalMaterial = createManifestDriver(unlitSurfaceManifest).factory
const rejectedMaterial: typeof normalMaterial = {
  ...normalMaterial,
  create(renderer) {
    const material = normalMaterial.create(renderer)
    return {
      ...material,
      ready: Promise.reject(new Error('Held-input pipeline rejection')),
      isReady: () => false,
      pipelineFor: () => null,
    }
  },
}

interface StatusEdgeObservations {
  bad: SurfaceStatus[]
  good: SurfaceStatus[]
}

function StatusEdgesFixture() {
  const throws = kind === 'surface-status-throw'
  const [changed, change] = useState(false)
  const threw = useRef(false)
  const [observations] = useState<StatusEdgeObservations>(() => ({ bad: [], good: [] }))
  Object.assign(window, { observedStatusEdges: observations })
  proof.request = change
  return (
    <div data-requested={changed} style={{ margin: 32 }}>
      <form id="status-owner" />
      <Surface canvasId={id} size={[192, 44]} materialFactory={throws || changed ? undefined : rejectedMaterial}
        onStatusChange={status => {
          observations.bad.push(status)
          if (throws && !threw.current && status.reason === 'form-explicit-association') {
            threw.current = true
            throw new Error('Held-input status callback failure')
          }
        }}>
        <input aria-label="Note" form={throws ? 'status-owner' : undefined} />
      </Surface>
      <Surface canvasId={id} size={[192, 44]} onStatusChange={status => observations.good.push(status)}>
        <button id="target">Continue</button>
      </Surface>
      {(!throws || changed) && (
        <SurfaceCanvas id={id} frameloop="manual" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={() => { proof.ready = true }} />
      )}
    </div>
  )
}

interface StartupObservations {
  first: SurfaceStatus[]
  replacement: SurfaceStatus[]
  inherited: SurfaceStatus[]
}

function StartupFixture() {
  const [subscribed, subscribe] = useState(false)
  const [replacement, replace] = useState(false)
  const [observations] = useState<StartupObservations>(() => ({ first: [], replacement: [], inherited: [] }))
  Object.assign(window, { observedStartup: observations })
  proof.request = subscribe
  proof.replace = () => replace(true)
  const notify = subscribed ? (status: SurfaceStatus) => {
    if (replacement) observations.replacement.push(status)
    else observations.first.push(status)
  } : undefined
  return (
    <div data-requested={subscribed} data-replacement={replacement}>
      <Surface canvasId={id} size={[192, 44]} onStatusChange={notify}>
        <input id="target" aria-label="Note" />
      </Surface>
      <SurfaceCanvas id={id} frameloop="manual" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', left: 360, top: 80 }}>
          <Surface size={[192, 44]} onStatusChange={status => observations.inherited.push(status)}>
            <div>Inherited canvas</div>
          </Surface>
        </div>
      </SurfaceCanvas>
    </div>
  )
}

interface SuspendedObservations {
  committed: SurfaceStatus[]
  draft: SurfaceStatus[]
  draftRendered: boolean
}

const blockedDraft = new Promise<void>(() => {})

function SuspendDraft({ draft, observations }: { draft: boolean; observations: SuspendedObservations }) {
  if (draft) {
    observations.draftRendered = true
    use(blockedDraft)
  }
  return null
}

function createPendingMaterial() {
  let reject = () => {}
  const factory: typeof normalMaterial = {
    ...normalMaterial,
    create(renderer) {
      const material = normalMaterial.create(renderer)
      const ready = new Promise<void>((_resolve, rejectReady) => {
        reject = () => rejectReady(new Error('Suspended Surface material rejection'))
      })
      return { ...material, ready, isReady: () => false, pipelineFor: () => null }
    },
  }
  return { factory, reject: () => reject() }
}

function SuspendedStatusFixture() {
  const [draft, setDraft] = useState(false)
  const [material] = useState(createPendingMaterial)
  const [observations] = useState<SuspendedObservations>(() => ({ committed: [], draft: [], draftRendered: false }))
  Object.assign(window, { observedSuspendedStatus: observations })
  proof.request = next => startTransition(() => setDraft(next))
  proof.rejectMaterial = material.reject
  const received = draft ? observations.draft : observations.committed
  return (
    <>
      <Suspense fallback={<div data-status-suspended />}>
        <div data-status-draft={draft}>
          <Surface canvasId={id} size={[192, 44]} inScene={!draft} exclusive={!draft}
            materialFactory={kind === 'status-suspended-material' ? material.factory : undefined} onStatusChange={status => received.push(status)}>
            <input id="target" aria-label="Retained note" />
          </Surface>
          <SuspendDraft draft={draft} observations={observations} />
        </div>
      </Suspense>
      <SurfaceCanvas id={id} frameloop="manual" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        onReady={() => { proof.ready = true }} />
    </>
  )
}

function FallbackFixture() {
  const [requested, request] = useState(false)
  const [statuses] = useState<SurfaceStatus[]>(() => [])
  Object.assign(window, { observedFallback: statuses })
  proof.request = request
  return (
    <div data-requested={requested} style={{ margin: 32 }}>
      <Surface canvasId={id} inScene={requested} size={[192, 120]} refresh="live" liveFallback="page"
        onStatusChange={status => statuses.push(status)}>
        <button id="target">Continue</button>
        <video src={film.href} width={160} height={90} controls={kind === 'status-video-controls'} muted autoPlay loop playsInline />
      </Surface>
      <SurfaceCanvas id={id} frameloop="manual" softwareRendering="allow" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        onReady={() => { proof.ready = true }} />
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The status fixture needs a root')
const isStatusEdge = kind === 'surface-status-throw' || kind === 'surface-status-material'
const isSuspended = kind === 'status-suspended' || kind === 'status-suspended-material'
const Fixture = kind === 'surface-status' ? StatusFixture : isStatusEdge ? StatusEdgesFixture :
  kind === 'status-startup' ? StartupFixture : isSuspended ? SuspendedStatusFixture : FallbackFixture
createRoot(root).render(<Fixture />)
