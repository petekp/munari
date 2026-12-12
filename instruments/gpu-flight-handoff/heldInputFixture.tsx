import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { paintStats, stepGpuFrame, Surface, SurfaceCanvas, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const id = 'held-input'
const size: readonly [number, number] = [320, 200]
const params = new URLSearchParams(location.search)
const kind = params.get('kind')
const isFormCase = kind === 'native-radio' || kind === 'external-form' || kind === 'contained-form' || kind === 'form-mutations'
const replayClip = kind === 'video-pixels' ? params.get('clip') : null
const film = replayClip ? new URL(replayClip, location.origin) : new URL('../../apps/lab/src/scenes/genie/film.mp4', import.meta.url)
if (replayClip && (film.origin !== location.origin || film.protocol !== location.protocol)) throw new Error('Use a video URL served by this fixture')
if (kind === 'cors') film.hostname = 'localhost'
if (kind === 'snapdom') enableSnapdomCapture({ always: true })
interface HandoffInputProof {
  ready: boolean
  request(next: boolean): void
  phase: SurfaceFrameContext['phase'] | null
  presentations: (string | null)[]
  clicks: { node: HTMLButtonElement; trusted: boolean }[]
  sources(): number
  paints(): number
  paintsAtScene: number
  requestedAt: number
  firstSceneMs: number
  warmCpuMs: number[]
  encoded: readonly [number, number] | null
  step(): ReturnType<typeof stepGpuFrame>
}

const proof: HandoffInputProof = {
  ready: false,
  request() {},
  phase: null,
  presentations: [],
  clicks: [],
  sources: () => paintStats().length,
  paints: () => paintStats()[0]?.paints ?? 0,
  paintsAtScene: 0,
  requestedAt: 0,
  firstSceneMs: 0,
  warmCpuMs: [],
  encoded: null,
  step() {
    const start = performance.now()
    const result = stepGpuFrame(id)
    if (proof.phase === 'lifting') proof.warmCpuMs.push(performance.now() - start)
    return result
  },
}
Object.assign(window, { handoffInputProof: proof })

function Fixture() {
  const [inScene, request] = useState(false)
  const parked = inScene && kind === 'offscreen'
  const fit = kind === 'video-cover' ? 'cover' : kind === 'video-none' ? 'none' : kind === 'video-density' ? 'fill' : undefined
  proof.request = next => {
    if (next) proof.requestedAt = performance.now()
    request(next)
  }
  return (
    <>
      {isFormCase && (
        <div style={{ position: 'absolute', left: 440, top: 48 }}>
          <form id="outside-form" />
          <input id="outside-radio" type="radio" name="shared-choice" aria-label="Outside choice" />
        </div>
      )}
      <div data-requested={inScene} style={{ margin: 48, marginTop: parked ? 5_000 : 48, width: size[0] }}>
        <Surface
          canvasId={id}
          size={size}
          inScene={inScene}
          refresh="live"
          resolution={kind === 'video-density' ? 2 : 'auto'}
          liveFallback="page"
          onFrame={({ phase }) => {
            proof.phase = phase
            if (phase === 'lifting') {
              const image = document.querySelector<HTMLImageElement>('canvas[data-munari-parked] img[src^="blob:"]')
              if (image) proof.encoded = [image.naturalWidth, image.naturalHeight]
            }
          }}
          onPresentationChange={presentation => {
            proof.presentations.push(presentation)
            if (presentation === 'scene') {
              proof.paintsAtScene = proof.paints()
              proof.firstSceneMs = performance.now() - proof.requestedAt
            }
          }}
        >
          <div style={{ width: size[0], height: size[1], background: '#fffeef', padding: 16, boxSizing: 'border-box' }}>
            <button id="target" onClick={event => proof.clicks.push({ node: event.currentTarget, trusted: event.isTrusted })}>Open note</button>
            {!isFormCase && kind !== 'iframe' && (
              <video id="film" src={film.href} width={160} height={90} style={{
                display: kind === 'video-resize' ? 'block' : undefined,
                objectFit: fit,
                objectPosition: fit === 'cover' ? '25% 80%' : undefined,
              }} controls={kind === 'video-controls'} muted autoPlay loop playsInline />
            )}
            {kind === 'iframe' && <iframe title="Embedded document" width={160} height={90} sandbox="" srcDoc="Embedded document" />}
            {(kind === 'native-radio' || kind === 'form-mutations') && (
              <input id="form-control" type="radio" name={kind === 'native-radio' ? 'shared-choice' : undefined} defaultChecked aria-label="Inside choice" />
            )}
            {kind === 'external-form' && <input id="form-control" form="outside-form" name="answer" aria-label="Answer" defaultValue="Retained answer" />}
            {kind === 'contained-form' && (
              <form id="contained-form">
                <input id="form-control" type="radio" name="shared-choice" defaultChecked aria-label="Inside choice" />
                <input id="form-peer" type="radio" name="shared-choice" aria-label="Other inside choice" />
              </form>
            )}
            <input id="note" aria-label="Note" defaultValue="Retain this note" style={{ display: 'block' }} />
          </div>
        </Surface>
      </div>
      <SurfaceCanvas
        id={id}
        frameloop="manual"
        pointerMode="surfaces"
        softwareRendering="allow"
        style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        onReady={() => { proof.ready = true }}
      />
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The fixture needs a root')
createRoot(root).render(<Fixture />)
