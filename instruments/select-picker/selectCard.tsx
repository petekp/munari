// The select-picker fixture's cards — the same layouts for both bindings, and
// what the probe reads from them.
//
// `?layout=overlap` lays two cards over each other, each with a select under
// the pressed point. The front card comes first in the DOM, and each card's
// slot is a stacking context, so the later card's content stands above the
// front one's and the front card relays (decisions.md #145). `?layout=bent`
// bends one card sideways, so its select is drawn BEND px right of its box.
// `?engine=snapdom` captures with snapDOM. `?slides` draws every frame, so
// `slideTo` moves the bent card at once.
import type { ReactNode } from 'react'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const query = new URLSearchParams(location.search)
export const bent = query.get('layout') === 'bent'
export const slides = query.has('slides')
/** One flat card, which three.js moves by its mesh and not by its vertices. */
export const carried = query.get('layout') === 'carried'
if (query.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

export const VIEW = { width: 800, height: 500 }
export const CARD = { width: 300, height: 200 }
const SELECT = { left: 40, top: 80, width: 200, height: 40 }
const BEND = 60

export interface CardPlace {
  readonly name: 'front' | 'covered'
  readonly left: number
  readonly top: number
}
const front: CardPlace = { name: 'front', left: 200, top: 140 }
export const cards: readonly CardPlace[] = bent || carried ? [front] : [front, { name: 'covered', left: 220, top: 150 }]

let slide = 0
export const slideOf = () => slide

export function bend(x: number, y: number) {
  return { x: x + slide + BEND * Math.sin((Math.PI * y) / CARD.height), y, z: 0 }
}

interface PickerCall {
  readonly card: string
  readonly isOpen: boolean
  readonly x: number
  readonly y: number
}

const inScene = new Set<string>()
const pickerCalls: PickerCall[] = []
const pickersSeen: PickerCall[] = []
const heard: { card: string; type: string; isTrusted: boolean }[] = []

function selectOf(card: string): HTMLSelectElement {
  const select = document.getElementById(card)
  if (!(select instanceof HTMLSelectElement)) throw new Error(`select-picker: no select in the ${card} card`)
  return select
}

function heldInPlace(select: HTMLSelectElement): boolean {
  for (let element = select.parentElement; element; element = element.parentElement) {
    if (element.style.translate !== '') return true
  }
  return false
}

function centreOf(select: HTMLSelectElement) {
  const box = select.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

const fixture = {
  isReady: () => inScene.size === cards.length,
  /** The centre of the front card's select, where the scene draws it. */
  drawnAt: () => ({
    x: front.left + SELECT.left + SELECT.width / 2 + slide + (bent ? BEND : 0),
    y: front.top + SELECT.top + SELECT.height / 2,
  }),
  read(card: string) {
    const select = selectOf(card)
    return {
      value: select.value,
      isOpen: select.matches(':open'),
      isFocused: document.activeElement === select,
      isHovered: select.hasAttribute('data-hover'),
      ...centreOf(select),
      isHeldInPlace: heldInPlace(select),
      heard: heard.filter(event => event.card === card),
      pickerCalls: pickerCalls.filter(call => call.card === card),
      pickersSeen: pickersSeen.filter(seen => seen.card === card),
    }
  },
  /** Draws the bent or carried card this many px right of its place. */
  slideTo: (x: number) => { slide = x },
  /** A change that makes Munari capture and draw the card again. */
  restyle: () => {
    const content = selectOf('front').parentElement
    if (content) content.style.background = '#cde'
  },
}
declare global {
  interface Window {
    selectPicker: typeof fixture
  }
}
window.selectPicker = fixture

export function notePresentation(card: string, presentation: string | null) {
  if (presentation === 'scene') inScene.add(card)
  else inScene.delete(card)
}

function listen(card: string, select: HTMLSelectElement | null) {
  if (!select) return
  const stop = new AbortController()
  // Headless Chrome on macOS closes the picker within a frame, so what it did is read at the call.
  if ('showPicker' in select) select.showPicker = () => {
    HTMLSelectElement.prototype.showPicker.call(select)
    pickerCalls.push({ card, isOpen: select.matches(':open'), ...centreOf(select) })
  }
  for (const type of ['mousedown', 'input', 'change']) {
    select.addEventListener(type, event => heard.push({ card, type, isTrusted: event.isTrusted }), { signal: stop.signal })
  }
  let wasOpen = false
  const watch = () => {
    if (stop.signal.aborted) return
    const isOpen = select.matches(':open')
    if (isOpen && !wasOpen) pickersSeen.push({ card, isOpen, ...centreOf(select) })
    wasOpen = isOpen
    requestAnimationFrame(watch)
  }
  watch()
  return () => stop.abort()
}

export function CardContent({ name }: { name: string }) {
  return (
    <div style={{ ...CARD, position: 'relative', background: name === 'front' ? '#dfe' : '#fde' }}>
      <select id={name} ref={select => listen(name, select)} defaultValue="one" style={{ position: 'absolute', ...SELECT }}>
        <option value="one">One</option>
        <option value="two">Two</option>
        <option value="three">Three</option>
      </select>
    </div>
  )
}

export function CardSlot({ place, children }: { place: CardPlace; children: ReactNode }) {
  return <div style={{ position: 'absolute', left: place.left, top: place.top, ...CARD }}>{children}</div>
}
