import { afterEach, beforeEach } from 'vitest'
import { forwardPointer, type ForwardPointerSample } from '@munari/core'

export const ROOT = { left: 0, top: 0, right: 360, bottom: 460 }

/** The hover-crossing events the log below is built from. */
const RECORDED = ['pointerover', 'pointerenter', 'pointerout', 'pointerleave', 'pointermove'] as const

/** Give `el` a fixed layout box. */
export function box(el: Element, left: number, top: number, right: number, bottom: number) {
  const rect = new DOMRect(left, top, right - left, bottom - top)
  el.getBoundingClientRect = () => rect
}

/** Texture coordinates that land on the centre of a box inside ROOT. */
export function uvOf(left: number, top: number, right: number, bottom: number) {
  const x = (left + right) / 2
  const y = (top + bottom) / 2
  return {
    u: (x - ROOT.left) / (ROOT.right - ROOT.left),
    v: 1 - (y - ROOT.top) / (ROOT.bottom - ROOT.top),
    x,
    y,
  }
}

export interface Log {
  type: string
  at: string
  x: number
  y: number
}

export let root: HTMLElement
export let trigger: HTMLElement
export let sibling: HTMLElement
export let log: Log[]
let recording: AbortController

export const TRIGGER_BOX = [20, 20, 120, 60] as const
export const SIBLING_BOX = [20, 100, 120, 140] as const

export function pointerSample(
  overrides: Partial<ForwardPointerSample> = {},
): ForwardPointerSample {
  return {
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: 0,
    pressure: 0,
    width: 1,
    height: 1,
    tiltX: 0,
    tiltY: 0,
    twist: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  }
}

export function installForwardFixture() {
    beforeEach(() => {
    document.body.innerHTML = ''
    document.body.removeAttribute('style')
    log = []
    recording = new AbortController()

    root = document.createElement('div')
    trigger = document.createElement('button')
    sibling = document.createElement('button')
    root.append(trigger, sibling)
    document.body.append(root)

    box(root, ROOT.left, ROOT.top, ROOT.right, ROOT.bottom)
    box(trigger, ...TRIGGER_BOX)
    box(sibling, ...SIBLING_BOX)

    // Record every pointer event where its listener actually sits, so a
    // non-bubbling event caught on an ancestor is distinguishable from one
    // dispatched there directly.
    const record = (el: Element | Document, name: string) => {
      for (const type of RECORDED) {
        el.addEventListener(type, (e) => {
          // A document and an element do not share one typed listener overload,
          // so the narrowing happens here. Anything that is not a pointer event
          // would drop out of the log, which fails the test that expected it.
          if (e instanceof PointerEvent) log.push({ type, at: name, x: e.clientX, y: e.clientY })
        }, { signal: recording.signal })
      }
    }
    record(trigger, 'trigger')
    record(sibling, 'sibling')
    record(root, 'root')
    record(document, 'document')

    // Module-state hygiene: a prior test's forwarded down with no matching up
    // leaves a surface drag live, and clearPointerState then defers (by
    // design). Release it before every test, and only then start the log.
    forwardPointer(root, 0.5, 0.5, 'up')
    log = []
  })

  afterEach(() => recording.abort())
}

export const typesAt = (at: string) => log.filter((l) => l.at === at).map((l) => l.type)
export const first = (type: string, at: string) => log.findIndex((l) => l.type === type && l.at === at)

/** The departure moves are spread over animation frames — let them land. */
export const settle = (n = 5) =>
  new Promise<void>((done) => {
    let left = n
    const tick = () => (--left > 0 ? requestAnimationFrame(tick) : done())
    requestAnimationFrame(tick)
  })

/** The real pointer event a relayed one follows, for the code that counts presses. */
export function realPointer(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', { at, x = 0, on = document, ...init }: PointerEventInit & { at: number; x?: number; on?: EventTarget }) {
  const event = trusted(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', screenX: x, ...init }))
  Object.defineProperty(event, 'timeStamp', { value: at })
  on.dispatchEvent(event)
}

/** What the browser sends while something scrolls, and once it stops. */
export function realScroll(type: 'scroll' | 'scrollend', at: number, target: EventTarget = document) {
  const event = trusted(new Event(type))
  Object.defineProperty(event, 'timeStamp', { value: at })
  target.dispatchEvent(event)
}

/** The browser's own click, which ends a real tap. */
export function realClick({ on = document.body, ...init }: PointerEventInit & { on?: Element } = {}) {
  const click = trusted(new PointerEvent('click', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', detail: 1, ...init }))
  on.dispatchEvent(click)
  return click
}

// Everything dispatched in tests is synthetic; the arbiter under test keys on
// `isTrusted`, so trusted events are relayed by shadowing the getter.
export function trusted<E extends Event>(e: E): E {
  Object.defineProperty(e, 'isTrusted', { value: true })
  return e
}
