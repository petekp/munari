// effects-list fixture — one card that draws every effect its renderer has and
// a key ring of the page's own. `?renderer=three|gpu` picks the entry and
// `?engine=snapdom` the capture; `?hang` keeps the ring's code from arriving
// until `release()`. `?with=broken` adds an effect whose code
// throws (addedEffects.ts).

import { useState, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { captureEngine, setCaptureEngine } from '@petepetrash/munari/advanced'
import { snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { release } from './arrival'

export interface RendererKit {
  readonly Card: ComponentType<{
    readonly inScene: boolean
    readonly hasEffects: boolean
    readonly onShown: (inScene: boolean) => void
    readonly children: ReactNode
  }>
  readonly Canvas: ComponentType
  /** Brings the card down to the page's plane. */
  readonly flatten: () => Promise<void>
}

const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') setCaptureEngine(snapdomCaptureEngine)

const { kit } = params.get('renderer') === 'gpu' ? await import('./gpuKit') : await import('./threeKit')

interface Asked {
  readonly inScene: boolean
  readonly hasEffects: boolean
}

let ask = (_: Asked) => {}
let isShownInScene = false
const heard = { presses: 0, hovers: 0, note: '' }

function Page() {
  const [{ inScene, hasEffects }, setAsked] = useState<Asked>({ inScene: false, hasEffects: true })
  ask = setAsked
  return (
    <>
      <main>
        <kit.Card inScene={inScene} hasEffects={hasEffects} onShown={(shown) => { isShownInScene = shown }}>
          <article className="card">
            <p>Twelve parts left the shop.</p>
            <button type="button" onClick={() => { heard.presses++ }} onPointerEnter={() => { heard.hovers++ }}>Pack</button>{' '}
            <input aria-label="Note" onChange={(event) => { heard.note = event.target.value }} />
          </article>
        </kit.Card>
      </main>
      <kit.Canvas />
    </>
  )
}

const fixture = {
  heard,
  release,
  engine: () => captureEngine().name,
  isInScene: () => isShownInScene,
  lift: () => ask({ inScene: true, hasEffects: true }),
  /** Lands the card. With `drops`, the same render takes every effect off its list. */
  async land({ drops = false } = {}) {
    await kit.flatten()
    ask({ inScene: false, hasEffects: !drops })
  },
  box() {
    const card = document.querySelector('.card')
    if (!card) throw new Error('effects-list: the page has no card')
    const { x, y, width, height } = card.getBoundingClientRect()
    return { x, y, width, height }
  },
}
Object.assign(window, { effectsList: fixture })

const root = document.getElementById('root')
if (!root) throw new Error('effects-list: the page has no #root')
createRoot(root).render(<Page />)
