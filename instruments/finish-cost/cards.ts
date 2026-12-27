// finish-cost cards — the cards both renderers' pages draw, and the hooks the
// runner calls through `window.finishCost`. `?case=` names one of the cases
// here, or a finish preset for a flat card. `?area=1.1` makes every card a
// tenth larger.

import type { SurfaceFinish } from '@petepetrash/munari/gpu'
import { finishes, type FinishPreset } from '../../registry/finishes/finishes'

export interface Card {
  readonly id: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly finish: Readonly<SurfaceFinish>
  readonly segments: [number, number]
  /** Degrees the card bends through, about an upright axis. */
  readonly curl: number
}

export const STAGE = { width: 680, height: 460 }
const GRID: readonly FinishPreset[] = [
  'lacquer-crimson', 'aluminum-blue', 'velvet-midnight', 'paper-office', 'ceramic-celadon', 'foil-holographic',
  'polymer-charcoal', 'rubber-black', 'wax-candle', 'glass-frosted', 'lacquer-crimson', 'paper-office',
]
const CURL = 120

const params = new URLSearchParams(location.search)
const side = Math.sqrt(Number(params.get('area') ?? '1'))

function card(id: string, centerX: number, centerY: number, width: number, height: number, finish: Readonly<SurfaceFinish>, curl = 0): Card {
  const size = { width: width * side, height: height * side }
  return { id, left: centerX - size.width / 2, top: centerY - size.height / 2, ...size, finish, curl, segments: curl ? [24, 4] : [1, 1] }
}
const single = (finish: Readonly<SurfaceFinish>, curl = 0) => [card('card', STAGE.width / 2, STAGE.height / 2, 560, 360, finish, curl)]

function cardsOf(name: string | null): Card[] {
  if (name === 'flat') return single(finishes['lacquer-crimson'])
  if (name === 'curl') return single({ ...finishes['aluminum-blue'], side: 'double' }, CURL)
  if (name === 'glass') return single(finishes['glass-frosted'])
  if (name === 'grid') return GRID.map((preset, i) => card(`card${i}`, 92 + (i % 4) * 164, 82 + Math.floor(i / 4) * 146, 146, 126, finishes[preset]))
  const [, finish] = Object.entries(finishes).find(([preset]) => preset === name) ?? []
  return finish ? single(finish) : []
}
export const CARDS = cardsOf(params.get('case'))

/** Where the point `x`, `y` from the card's top left corner goes on a bent card. */
export function bend({ width, curl }: Card, x: number, y: number) {
  const radius = width / ((curl * Math.PI) / 180)
  const angle = (x - width / 2) / radius
  return { x: width / 2 + radius * Math.sin(angle), y, z: radius * (Math.cos(angle) - 1) }
}

/** The key light on its loop, for `turn` from 0 to 1. */
export const keyAt = (turn: number) => ({
  x: STAGE.width / 2 + 280 * Math.cos(turn * 2 * Math.PI),
  y: STAGE.height / 2 + 160 * Math.sin(turn * 2 * Math.PI),
})
export const KEY = { ...keyAt(0), z: 260, brightness: 1 }

const inScene = new Set<string>()
export function setInScene(id: string, isInScene: boolean) {
  if (isInScene) inScene.add(id)
  else inScene.delete(id)
}

/** Gives the runner `draw(turn)`, which asks for one frame. */
export function expose(draw: (turn: number) => void) {
  Object.assign(window, { finishCost: { cards: CARDS.length, ready: () => inScene.size === CARDS.length, draw } })
}

export function pageRoot(): HTMLElement {
  const root = document.getElementById('root')
  if (!root) throw new Error('finish-cost: the page has no #root')
  return root
}
