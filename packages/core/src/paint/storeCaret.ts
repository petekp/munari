// Store caret — the text caret drawn on a finished raster, for an engine whose
// captures hold none.
//
// The law: a caret that moves or blinks costs an upload, never a capture. The
// pixels under it are kept, so taking it off puts back what the raster had.
// While a typed letter waits for its capture, the caret stays where the
// pictured text ends. Drawn at the live position instead, it ran up to four
// letters ahead of the text (2026-12-21, snapDOM, typing at 60 ms a letter).
//
// The blink follows the renderer. The next blink is timed only after a draw
// has shown the last one, so a Surface that is unmounted, culled, resting on
// the page or without a renderer runs no timer, and neither does one whose
// canvas is off the screen.
//
// Ownership: sourceCaret.ts loads this module when text first takes focus, and
// rasterizedSource.ts calls it around each raster and re-cut. textCaret.ts reads
// where the caret is. This module draws it and owns its listeners and timer.

import { captureContext } from './captureMemory'
import type { CaptureClock } from './captureClock'
import type { CaptureCanvas, PaintReason } from './domTextureSource'
import { holdPrivateRoot } from './fieldText'
import type { PaintPlacement } from './rasterCarry'
import { boxUnder, focusedText, isTextField, readTextCaret, type TextCaret, type TextField } from './textCaret'

/**
 * How long the caret stays on, then off. Chrome's own default. A page cannot
 * read a user's system setting.
 */
export const CARET_BLINK_MS = 500

export interface StoreCaretHost {
  readonly body: Pick<CaptureCanvas, 'canvas' | 'element' | 'painted' | 'paintPlacement'>
  readonly clock: CaptureClock
  /** The captured element, and each live node a copy inside it stands for. */
  readonly roots: ReadonlySet<HTMLElement>
  /** The store's pixels changed with no new capture. `wake` is false while a draw of an earlier change is still owed. */
  readonly changed: (wake: boolean) => void
}

export interface StoreCaret {
  /** A capture reads the DOM now, which may have moved focus without an event. */
  readonly read: () => void
  /** A raster is about to replace the whole store. */
  readonly forget: () => void
  /** The raster of the last `read` is in the store, lying at `placement`. */
  readonly land: (placement: PaintPlacement) => void
  /** Take the caret off before the store is re-cut. Returns what draws it again. */
  readonly lift: (reason: PaintReason) => () => void
  /** Whether the last `selectionchange` only moved a caret over text a capture has read. */
  readonly onlyMoved: () => boolean
  /** Focus, or the set of roots, may have changed. */
  readonly refresh: () => void
  /** A renderer drew the store's present pixels on `view`. */
  readonly shown: (view?: Element) => void
  readonly dispose: () => void
}

/** A field whose `selectionStart` the browser withholds, and its caret as counted from the user's typing. */
interface CountedField {
  readonly field: TextField
  readonly offset: number
  readonly length: number
}

const COUNTED_INPUT = /^(insertText|insertFromPaste|deleteContentBackward)$/

/**
 * Browsers answer null for `selectionStart` on email and number fields. An
 * empty one has its caret at 0, and typing in an email field moves it by what
 * the typing adds. Any other move leaves it unknown, and an unknown caret is
 * not drawn.
 */
function createCaretOffsets() {
  let counted: CountedField | null = null
  let afterInput = false
  return {
    of(field: TextField): number | null {
      const { selectionStart, selectionEnd, value } = field
      if (selectionStart !== null) return selectionStart === selectionEnd ? selectionStart : null
      if (value === '' && !field.validity.badInput) counted = { field, offset: 0, length: 0 }
      return counted?.field === field && counted.length === value.length ? counted.offset : null
    },
    input(event: Event) {
      const { target: field } = event
      const from = counted?.field === field ? counted : null
      const counts = event instanceof InputEvent && COUNTED_INPUT.test(event.inputType)
      const known = from && counts && field instanceof HTMLInputElement && field.type === 'email'
      counted = known ? { field, offset: from.offset + field.value.length - from.length, length: field.value.length } : null
      afterInput = true
    },
    selectionMoved() {
      if (!afterInput) counted = null
      afterInput = false
    },
  }
}

const textOf = (text: HTMLElement) => isTextField(text) ? text.value : text.textContent

/** Which of the canvases that drew the store are on the screen. */
function createSight(moved: () => void) {
  const views = new Set<Element>()
  const hidden = new Set<Element>()
  let unplaced = false
  const observer = 'IntersectionObserver' in globalThis ? new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) hidden.delete(target)
      else hidden.add(target)
    }
    moved()
  }) : null
  return {
    /** False for a canvas already known. A draw that cannot name its canvas counts as on the screen. */
    add(view?: Element) {
      if (!view) {
        const first = !unplaced
        unplaced = true
        return first
      }
      if (views.has(view)) return false
      views.add(view)
      observer?.observe(view)
      return true
    },
    clear: () => unplaced || views.size > hidden.size,
    stop: () => observer?.disconnect(),
  }
}

export function createStoreCaret({ body, clock, roots, changed }: StoreCaretHost): StoreCaret {
  const { canvas, element } = body
  const doc = element.ownerDocument
  const under = doc.createElement('canvas')
  let kept: { readonly key: string; readonly x: number; readonly y: number } | null = null

  // While `edits` is ahead of `editsLanded`, the store pictures older text and
  // the caret stays at `held`. An edit past `editsRead` still needs a capture.
  let edits = 0
  let editsRead = 0
  let editsLanded = 0
  let caretRead: TextCaret | null = null
  let held: TextCaret | null = null

  let blinkStart = clock.now()
  let cancelBlink: (() => void) | null = null
  let awaitsDraw = false
  let refreshing = false
  let ranged = false
  let movedOnly = false
  let listening: AbortController | null = null
  let disposed = false
  let entry: HTMLElement | null = null
  let entryInside = false
  let entryText: string | null = null
  const offsets = createCaretOffsets()

  // ── where the caret is ─────────────────────────────────────────────────

  const focusedRoot = () => {
    for (const root of roots) if (focusedText(root)) return root
    return null
  }

  /**
   * Listens while text under a root has focus. The page starts its blink again
   * when focus moves to other text, and when the focused node itself moves to
   * another parent (Chrome 159, `moveBefore`, 2026-12-22).
   */
  const followEntry = () => {
    const root = focusedRoot()
    const focused = root && focusedText(root)
    const inside = element.contains(focused)
    if (focused && (focused !== entry || inside !== entryInside)) blinkStart = clock.now()
    if (focused !== entry) entryText = focused && textOf(focused)
    entry = focused
    entryInside = inside
    if (focused) listen()
    else {
      listening?.abort()
      listening = null
    }
  }

  /** Text a script sets fires no `input`: only the text itself tells. */
  const followText = () => {
    const text = entry && textOf(entry)
    if (text !== entryText) edits++
    entryText = text
  }

  const inFocusedRoot = ({ target }: Event) => target instanceof Node && focusedRoot()?.contains(target) === true

  const readCaret = (): TextCaret | null => {
    const root = focusedRoot()
    const caret = root && readTextCaret(root, offsets.of)
    if (!root || !caret || element.contains(root)) return caret
    // A copy laid out alike stands for this live node, so its caret is as far
    // from the copy's corner as the live one is from the node's.
    const copy = element.firstElementChild
    const corner = copy instanceof HTMLElement ? boxUnder(element, copy) : null
    return corner && { ...caret, x: caret.x + corner.x, y: caret.y + corner.y }
  }

  const present = (): TextCaret | null => {
    followText()
    const live = readCaret()
    if (!live || edits === editsLanded) held = live
    return held
  }

  // ── pixels ─────────────────────────────────────────────────────────────

  const texelsOf = (caret: TextCaret, { origin, pitch }: PaintPlacement) => {
    const x = Math.round(origin[0] + caret.x * pitch[0])
    const y = Math.round(origin[1] + caret.y * pitch[1])
    const width = Math.max(1, Math.round(pitch[0]))
    const height = Math.max(1, Math.round(origin[1] + (caret.y + caret.height) * pitch[1]) - y)
    return { x, y, width, height, key: [x, y, width, height, caret.color, caret.opacity].join() }
  }

  const takeOff = () => {
    const ctx = kept && captureContext(canvas)
    if (kept && ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(kept.x, kept.y, under.width, under.height)
      ctx.drawImage(under, kept.x, kept.y)
    }
    kept = null
  }

  const putOn = (caret: TextCaret, placement: PaintPlacement) => {
    const { x, y, width, height, key } = texelsOf(caret, placement)
    const ctx = captureContext(canvas)
    under.width = width
    under.height = height
    const keep = captureContext(under)
    if (!ctx || !keep) return
    keep.drawImage(canvas, x, y, width, height, 0, 0, width, height)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = caret.opacity
    ctx.fillStyle = caret.color
    ctx.fillRect(x, y, width, height)
    ctx.globalAlpha = 1
    kept = { key, x, y }
  }

  // ── the blink ──────────────────────────────────────────────────────────

  const halfBlinks = () => Math.floor((clock.now() - blinkStart) / CARET_BLINK_MS)
  const lit = (caret: TextCaret) => caret.still || halfBlinks() % 2 === 0
  const sight = createSight(schedule)

  const stopBlink = () => {
    cancelBlink?.()
    cancelBlink = null
  }

  function schedule() {
    const blinks = !disposed && listening !== null && held !== null && !held.still && !awaitsDraw && sight.clear()
    if (!blinks) stopBlink()
    else cancelBlink ??= clock.wait(() => {
      cancelBlink = null
      redraw()
      schedule()
    }, blinkStart + (halfBlinks() + 1) * CARET_BLINK_MS - clock.now())
  }

  function redraw() {
    if (!body.painted()) return
    const caret = present()
    const drawn = caret && lit(caret) ? caret : null
    const placement = body.paintPlacement()
    if ((drawn && texelsOf(drawn, placement).key) === (kept && kept.key)) return
    takeOff()
    if (drawn) putOn(drawn, placement)
    const wake = !awaitsDraw
    awaitsDraw = true
    changed(wake)
  }

  // ── what the user does ─────────────────────────────────────────────────

  const isRange = () => {
    const active = doc.activeElement
    if (isTextField(active)) return active.selectionStart !== active.selectionEnd
    return doc.getSelection()?.isCollapsed === false
  }

  const restart = () => {
    blinkStart = clock.now()
    stopBlink()
    refresh()
  }

  function listen() {
    if (listening) return
    listening = new AbortController()
    const options = { capture: true, passive: true, signal: listening.signal }
    listening.signal.addEventListener('abort', holdPrivateRoot(doc))
    ranged = isRange()
    doc.addEventListener('selectionchange', () => {
      const range = isRange()
      followText()
      movedOnly = !range && !ranged && edits === editsRead
      ranged = range
      offsets.selectionMoved()
      restart()
    }, options)
    doc.addEventListener('input', (event) => {
      if (!inFocusedRoot(event)) return
      edits++
      offsets.input(event)
      restart()
    }, options)
    // A scroll moves the text in the next picture, not in this one.
    doc.addEventListener('scroll', (event) => {
      if (!inFocusedRoot(event)) return
      edits++
      refresh()
    }, options)
    doc.addEventListener('focusout', refresh, options)
    doc.defaultView?.addEventListener('blur', refresh, options)
    doc.defaultView?.addEventListener('focus', restart, options)
  }

  function refresh() {
    if (refreshing) return
    refreshing = true
    queueMicrotask(() => {
      refreshing = false
      if (disposed) return
      followEntry()
      redraw()
      schedule()
    })
  }

  refresh()

  return {
    read: () => {
      followEntry()
      followText()
      editsRead = edits
      caretRead = readCaret()
    },
    forget: () => { kept = null },
    land: (placement) => {
      editsLanded = editsRead
      followText()
      if (edits !== editsLanded) held = caretRead
      const caret = present()
      if (caret && lit(caret)) putOn(caret, placement)
      // The new paint is owed a draw, which shows this caret with it.
      awaitsDraw = true
      schedule()
    },
    lift: (reason) => {
      const caret = kept && held
      takeOff()
      // The carried pixels hold the old layout until a capture of the new one lands.
      if (reason === 'box') edits++
      return () => { if (caret) putOn(caret, body.paintPlacement()) }
    },
    onlyMoved: () => listening !== null && movedOnly,
    refresh,
    shown: (view) => {
      const isNew = sight.add(view)
      if (!isNew && !awaitsDraw) return
      awaitsDraw = false
      // The caret may have been drawn before a blink the draw came after.
      if (listening) redraw()
      schedule()
    },
    dispose: () => {
      disposed = true
      stopBlink()
      listening?.abort()
      sight.stop()
    },
  }
}
