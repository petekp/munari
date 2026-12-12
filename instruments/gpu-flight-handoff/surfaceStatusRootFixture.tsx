// The three.js page of probe:surface-status: a root Surface whose draft render,
// started in a transition, suspends while the committed Surface lifts. The
// canvas mounts from a sibling, so the lift's presentation change reaches the
// Surface without a render of its own; only the committed callback may hear it.
import { startTransition, Suspense, use, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createSurface, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'

const id = 'status-root'
const surface = createSurface('status-root')

const proof = {
  ready: false,
  request(_next: boolean) {},
  mountCanvas() {},
}
Object.assign(window, { surfaceStatusProof: proof })

interface SuspendedObservations {
  committed: SurfacePresentation[]
  draft: SurfacePresentation[]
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

function SceneCanvas() {
  const [mounted, mount] = useState(false)
  proof.mountCanvas = () => mount(true)
  if (!mounted) return null
  return (
    <SurfaceCanvas id={id} frameloop="always" softwareRendering="allow" style={{ position: 'fixed', inset: 0 }}
      camera={{ fov: 42, position: [0, 0, 1000] }} onCreated={() => { proof.ready = true }}>
      <Surface.Mesh surface={surface} />
    </SurfaceCanvas>
  )
}

function SuspendedStatusFixture() {
  const [draft, setDraft] = useState(false)
  const [observations] = useState<SuspendedObservations>(() => ({ committed: [], draft: [], draftRendered: false }))
  Object.assign(window, { observedSuspendedStatus: observations })
  proof.request = next => startTransition(() => setDraft(next))
  const received = draft ? observations.draft : observations.committed
  return (
    <>
      <Suspense fallback={<div data-status-suspended />}>
        <div data-status-draft={draft} style={{ margin: 32 }}>
          <Surface.Root surface={surface} canvasId={id} inScene onPresentationChange={presentation => received.push(presentation)}>
            <Surface.HTML size={[192, 44]}>
              <input id="target" aria-label="Retained note" style={{ width: 192, height: 44, boxSizing: 'border-box' }} />
            </Surface.HTML>
          </Surface.Root>
          <SuspendDraft draft={draft} observations={observations} />
        </div>
      </Suspense>
      <SceneCanvas />
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The root status fixture needs a root')
createRoot(root).render(<SuspendedStatusFixture />)
