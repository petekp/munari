// edge-light-neighbours fixture — four cards around the point where the key
// light stands. `?renderer=three|gpu` picks the entry, `?lit=` names the cards
// with an `edgeLight()`, and `?scene=` the ones that start in the scene.
//
// The faces hold no text and the ground is one color, so every pixel of a face
// that differs from the face's own color shows light from somewhere else.

import { useState, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

export interface RendererKit {
  readonly Card: ComponentType<{
    readonly inScene: boolean
    readonly lit: boolean
    readonly onShown: (inScene: boolean) => void
    readonly children: ReactNode
  }>
  readonly Canvas: ComponentType
  readonly moveLight: (x: number, y: number) => void
}

const CARDS = ['a', 'b', 'c', 'd'] as const
type CardId = (typeof CARDS)[number]
const MEET = { x: 300, y: 220 }

const params = new URLSearchParams(location.search)
const { kit } = params.get('renderer') === 'gpu' ? await import('./gpuKit') : await import('./threeKit')
const named = (name: string) => (params.get(name) ?? '').split('')
const lit = named('lit')

const shown = new Map<string, boolean>()
let setInScene = (_id: CardId, _inScene: boolean) => {}

function Cards() {
  const [inScene, update] = useState<ReadonlySet<string>>(new Set(named('scene')))
  setInScene = (id, on) => update((current) => new Set(on ? [...current, id] : [...current].filter((other) => other !== id)))
  return (
    <>
      <main>
        {CARDS.map((id) => (
          <kit.Card key={id} inScene={inScene.has(id)} lit={lit.includes(id)} onShown={(on) => shown.set(id, on)}>
            <article id={id} className="card" />
          </kit.Card>
        ))}
      </main>
      <kit.Canvas />
    </>
  )
}

/** What a page does to card b while the canvas rests, each in one step. */
const CHANGES = {
  moves: () => cardElement('b').style.setProperty('transform', 'translateX(-16px)'),
  restyles: () => document.head.append(Object.assign(document.createElement('style'), { textContent: '#b { border-radius: 60px }' })),
}

function cardElement(id: CardId): HTMLElement {
  const element = document.getElementById(id)
  if (!element) throw new Error(`edge-light-neighbours: the page has no card ${id}`)
  return element
}

const fixture = {
  // fixed-wait: not a wait. A script's own animation changes the page inside an animation frame too.
  change: (name: keyof typeof CHANGES) => new Promise<void>((resolve) => requestAnimationFrame(() => {
    CHANGES[name]()
    resolve()
  })),
  moveLight: () => kit.moveLight(MEET.x, MEET.y),
  /** Has every card reached the side it was asked for? */
  isSettled: (inScene: string) => CARDS.every((id) => (shown.get(id) ?? false) === inScene.includes(id)),
  setInScene: (id: CardId, on: boolean) => setInScene(id, on),
  boxes: () => CARDS.map((id) => {
    const box = cardElement(id).getBoundingClientRect()
    return { id, x: box.x, y: box.y, width: box.width, height: box.height, radius: Number.parseFloat(params.get('radius') ?? '14') }
  }),
}
Object.assign(window, { neighbours: fixture })

document.documentElement.style.setProperty('--radius', params.get('radius') ?? '14px')
const root = document.getElementById('root')
if (!root) throw new Error('edge-light-neighbours: the page has no #root')
createRoot(root).render(<Cards />)
