// Paired capture fixture — a card whose button adds a mark behind a wipe from
// one capture of the card to the next.
//
// The card is live on the page throughout. It is laid out at 420 px and shown
// smaller, so a capture at layout size must land on a scaled box. The canvas
// covers the viewport and draws only the wipe. The runner holds the wipe's first
// draw through `window.handoff.draw`, and freezes the clock the wipe reads.
//
// `engine=snapdom` picks the snapDOM capture.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree } from '@react-three/fiber'
import type { Mesh } from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { Surface, SurfaceCanvas, useCaptureTransition, useSurfaceHandle, useSurfaceStatus, type CaptureTransition } from '@petepetrash/munari'
import { createVisualCopy, useCaptureTransitionEffect, type CaptureTransitionSnapshot } from '@petepetrash/munari/advanced'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'
import { createCaptureWipe } from '../../apps/lab/src/lib/captureWipe'

if (new URLSearchParams(window.location.search).get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

const CARD_WIDTH = 420
const CARD_HEIGHT = 270
const SHOWN_WIDTH = 342
const WIPE_MS = 320
const MARK_PLACES = [{ left: '74%', top: '4%' }, { left: '32%', top: '60%' }]

declare global {
  interface Window {
    /** Set by run.mjs before the page loads. False keeps the wipe from drawing. */
    handoff: { draw: boolean }
    __pairedCapture: { engine: string | null }
  }
}
window.__pairedCapture = { engine: null }

function snapshot(card: HTMLElement): CaptureTransitionSnapshot | null {
  const visual = createVisualCopy(card)
  return visual.refused === undefined ? { element: visual.node, size: [CARD_WIDTH, CARD_HEIGHT] } : null
}

interface Wipe {
  card: HTMLElement
  visible: boolean
  began: number | null
}

function CardWipe({ transition }: { transition: CaptureTransition }) {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const [resources] = useState(createCaptureWipe)
  const mesh = useRef<Mesh>(null)
  const active = useRef<Wipe | null>(null)
  if (!(gl instanceof WebGPURenderer)) throw new Error('The wipe needs SurfaceCanvas')

  useEffect(() => () => resources.dispose(), [resources])

  const end = () => {
    active.current = null
    if (mesh.current) mesh.current.visible = false
    invalidate()
  }
  const { cover } = useCaptureTransitionEffect(transition, {
    accept: ({ target: card }) => {
      if (active.current) return 'wait'
      const before = snapshot(card)
      if (!before) return 'skip'
      const wipe: Wipe = { card, visible: false, began: null }
      active.current = wipe
      return {
        before,
        after: () => snapshot(card),
        copy: (frame, side) => {
          const incoming = side === 'after'
          if (!incoming) {
            const ratio = gl.getPixelRatio()
            resources.atlas.setSize(2 * Math.ceil(frame.width * ratio), Math.ceil(frame.height * ratio))
            resources.inset.value = 0.5 / resources.atlas.width
          }
          const width = resources.atlas.width / 2
          resources.atlas.viewport.set(incoming ? width : 0, 0, width, resources.atlas.height)
          resources.copy.render(gl, resources.atlas, frame.texture, !incoming)
          wipe.visible = true
        },
        ready: () => {
          wipe.began = performance.now()
          invalidate()
        },
        abort: end,
      }
    },
    finish: end,
  })

  useFrame(() => {
    const wipe = active.current
    if (!wipe || !mesh.current) return
    const elapsed = wipe.began === null ? 0 : performance.now() - wipe.began
    if (elapsed >= WIPE_MS) return end()
    mesh.current.visible = wipe.visible && window.handoff.draw
    const card = wipe.card.getBoundingClientRect()
    const canvas = gl.domElement.getBoundingClientRect()
    resources.rect.value.set(
      (2 * (card.left - canvas.left) + card.width) / canvas.width - 1,
      1 - (2 * (card.top - canvas.top) + card.height) / canvas.height,
      (2 * card.width) / canvas.width,
      (2 * card.height) / canvas.height,
    )
    resources.progress.value = elapsed / WIPE_MS
    invalidate()
  })

  return <mesh ref={mesh} geometry={resources.geometry} material={resources.material} frustumCulled={false} visible={false} raycast={() => {}} {...cover} />
}

function App() {
  const surface = useSurfaceHandle('paired-capture')
  const { engine } = useSurfaceStatus(surface)
  const transition = useCaptureTransition({ reducedMotion: 'play' })
  const [name, setName] = useState('')
  const [marks, setMarks] = useState(0)
  useEffect(() => { window.__pairedCapture.engine = engine }, [engine])
  return (
    <>
      <div className="place" style={{ transform: `scale(${SHOWN_WIDTH / CARD_WIDTH})` }}>
        <Surface.Root surface={surface} inScene={false}>
          <Surface.HTML size={[CARD_WIDTH, CARD_HEIGHT]}>
            <div className="card">
              <div>
                <h1>Ciao.</h1>
                <p>A little HTML. Add your name and a mark.</p>
                <button type="button" onClick={(event) => transition.start(event.currentTarget.closest<HTMLElement>('.card'), () => setMarks((count) => count + 1))}>Add a mark</button>
              </div>
              <div>
                <input
                  aria-label="Name"
                  autoComplete="off"
                  value={name}
                  onFocus={() => transition.finish()}
                  onChange={(event) => {
                    transition.finish()
                    setName(event.target.value)
                  }}
                />
                <p className="line">{name ? `For ${name}, with love.` : 'Greetings from the web.'}</p>
              </div>
              {MARK_PLACES.slice(0, marks).map((place) => <span key={place.left} className="mark" style={place}>par avion</span>)}
            </div>
          </Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        pointerMode="surfaces"
        softwareRendering="allow"
        frameloop="demand"
        gl={{ alpha: true }}
        style={{ position: 'fixed', inset: 0 }}
        onCreated={(state) => state.gl.setClearAlpha(0)}
      >
        <CardWipe transition={transition} />
      </SurfaceCanvas>
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(<App />)
