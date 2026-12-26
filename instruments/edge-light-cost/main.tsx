// edge-light-cost fixture — four rounded cards on one canvas, whose key light
// stands over the point where they meet, or circles it. `?renderer=three|gpu` picks the entry, and
// `?start=page` leaves the cards on the page until `lift()`. `?stay=2` keeps the
// last two on the page throughout, where the glow of the others stops at them.

import { useState, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

export interface RendererKit {
  readonly Card: ComponentType<{
    readonly inScene: boolean
    readonly lit: boolean
    readonly onScene: () => void
    readonly children: ReactNode
  }>
  readonly Canvas: ComponentType<{ readonly onReady: () => void }>
  readonly moveLight: (x: number, y: number) => void
}

const CARDS = ['Deployments', 'Revenue', 'Project', 'Controls'] as const
const MEET = { x: 600, y: 430 }

const params = new URLSearchParams(location.search)
const { kit } = params.get('renderer') === 'gpu' ? await import('./gpuKit') : await import('./threeKit')

const crossing = CARDS.slice(0, CARDS.length - Number(params.get('stay') ?? '0'))

const presented = new Set<string>()
let isCanvasReady = false
let lastPresentedAt = 0
let setLit = (_: boolean) => {}
let setInScene = (_: boolean) => {}

function Cards() {
  const [lit, updateLit] = useState(params.get('lit') === '1')
  const [inScene, updateInScene] = useState(params.get('start') !== 'page')
  setLit = updateLit
  setInScene = updateInScene
  return (
    <>
      <main>
        {CARDS.map((title) => (
          <kit.Card key={title} inScene={inScene && crossing.includes(title)} lit={lit} onScene={() => { presented.add(title); lastPresentedAt = performance.now() }}>
            <article className="card"><h2>{title}</h2><p>128 this week, 3 rolled back</p></article>
          </kit.Card>
        ))}
      </main>
      <kit.Canvas onReady={() => { isCanvasReady = true }} />
    </>
  )
}

let isCircling = false
let turn = 0
function moveLight() {
  if (isCircling) turn += 0.05
  const reach = isCircling ? 1 : 0
  kit.moveLight(MEET.x + 60 * reach * Math.cos(turn), MEET.y + 40 * reach * Math.sin(turn))
  requestAnimationFrame(moveLight)
}
requestAnimationFrame(moveLight)

const fixture = {
  canvasReady: () => isCanvasReady,
  allInScene: () => presented.size === crossing.length,
  lastPresentedAt: () => lastPresentedAt,
  light: (on: boolean) => setLit(on),
  circle: (on: boolean) => { isCircling = on },
  lift: () => setInScene(true),
}
Object.assign(window, { edgeLightCost: fixture })

const root = document.getElementById('root')
if (!root) throw new Error('edge-light-cost: the page has no #root')
createRoot(root).render(<Cards />)
