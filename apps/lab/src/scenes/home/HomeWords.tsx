// Home words — the tagline, where each word does what it says.
//
// HTML takes typing, 3D is solid, Shaders is drawn by one, and Unified joins them:
// a press runs every effect over the whole line, which still takes typing. The line
// is one Surface, so the letters on screen are always the page's own letters.
//
// Drawing stops IDLE_MS after the last move, press or keystroke, and while the line
// is off screen. The pointer moves the letters only near the line, so a drag in the
// demo below never pays for both.
//
// Each word is measured against the line, never the window: in Safari the scene keeps
// the line parked 100,000 px off screen while it draws it.
//
// Ownership: this file owns the words, the pointer and the clock. homeWordsMaterial.ts
// draws them.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { Surface, SurfaceCanvas, requestGpuFrame, useCaptureSupport, type SurfaceFrameContext, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { wordsMaterial, type WordsUniforms } from './homeWordsMaterial'

const IDLE_MS = 5000
const GROW_S = 0.9
// The line joins once by itself, long enough to see it finish and hold.
const SHOW_FROM_MS = 1700
const SHOW_UNTIL_MS = 4300
const NEAR_PX = 80
// The type height the material's pixel sizes were tuned at, as a line box.
const TUNED_LINE_PX = 178

const ease = (t: number) => t * t * (3 - 2 * t)

interface Words { box: RefObject<HTMLDivElement | null>; line: RefObject<HTMLHeadingElement | null>; html: RefObject<HTMLSpanElement | null>; solid: RefObject<HTMLSpanElement | null>; shaded: RefObject<HTMLSpanElement | null>; tag: RefObject<HTMLDivElement | null> }

interface Box { left: number; top: number; right: number; bottom: number; width: number; height: number }

function placeInLine(word: HTMLElement, line: HTMLElement): Box {
  const r = word.getBoundingClientRect(), from = line.getBoundingClientRect()
  return { left: r.left - from.left, top: r.top - from.top, right: r.right - from.left, bottom: r.bottom - from.top, width: r.width, height: r.height }
}

/** Keeps the inspector's box on the word while it is typed. */
function useInspectorTag({ line, html, tag }: Words, wake: () => void) {
  useEffect(() => {
    const word = html.current, mark = tag.current, root = line.current
    if (!word || !mark || !root) return
    const size = mark.querySelector('i')
    const place = () => {
      const r = placeInLine(word, root)
      mark.style.transform = `translate(${r.left}px, ${r.top}px)`
      mark.style.width = `${r.width}px`
      mark.style.height = `${r.height}px`
      if (size) size.textContent = `${r.width.toFixed(1)} × ${r.height.toFixed(1)}`
      wake()
    }
    place()
    const resized = new ResizeObserver(place)
    resized.observe(word)
    resized.observe(root)
    const typed = new MutationObserver(place)
    typed.observe(word, { characterData: true, childList: true, subtree: true })
    void document.fonts.ready.then(place)
    return () => { resized.disconnect(); typed.disconnect() }
  }, [line, html, tag, wake])
}

/** The line's own size. A Surface without one keeps its first width while the scene holds it, so a turned phone would cut the line. */
function useLineSize(line: Words['line']) {
  const [size, setSize] = useState<readonly [number, number]>()
  useLayoutEffect(() => {
    const element = line.current
    if (!element) return
    const measure = () => setSize((was) => was?.[0] === element.offsetWidth && was[1] === element.offsetHeight ? was : [element.offsetWidth, element.offsetHeight])
    measure()
    const resized = new ResizeObserver(measure)
    resized.observe(element)
    return () => resized.disconnect()
  }, [line])
  return size
}

/** The last pointer place near the line, in the window's pixels. */
function useNearPointer(box: Words['box'], wake: () => void) {
  const pointer = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const follow = (event: PointerEvent) => {
      const r = box.current?.getBoundingClientRect()
      const isNear = r !== undefined && event.clientY > r.top - NEAR_PX && event.clientY < r.bottom + NEAR_PX
      if (!isNear) return
      pointer.current = { x: event.clientX, y: event.clientY }
      wake()
    }
    window.addEventListener('pointermove', follow, { passive: true })
    window.addEventListener('pointerdown', follow, { passive: true })
    return () => { window.removeEventListener('pointermove', follow); window.removeEventListener('pointerdown', follow) }
  }, [box, wake])
  return pointer
}

function useWordsFrame({ line, solid, shaded }: Words, pointer: ReturnType<typeof useNearPointer>, clock: RefObject<{ awake: number; isJoined: boolean; isSeen: boolean }>) {
  const moving = useRef({ x: 0, y: 0, grown: 0, front: 0, time: 0, hasStarted: false })
  return useCallback((ctx: SurfaceFrameContext<WordsUniforms>) => {
    const page = ctx.pageRect, s = moving.current
    if (!page || !line.current || !solid.current || !shaded.current || ctx.presentation !== 'scene') return false
    const a = placeInLine(solid.current, line.current), b = placeInLine(shaded.current, line.current)
    const dt = Math.min(0.033, ctx.dtMs / 1000), idle = (performance.now() - clock.current.awake) / IDLE_MS
    s.time += dt * Math.min(1, Math.max(0, (1 - idle) / 0.4))
    s.grown = Math.min(1, s.grown + dt / GROW_S)
    s.front = Math.min(1, Math.max(0, s.front + (clock.current.isJoined ? dt : -dt) / GROW_S))
    // A line box reaches over the line above it, so a word's own part starts lower.
    const part = (r: Box) => [r.left - 2, r.top + r.height * 0.16, r.right + 2, r.bottom]
    const joined = ease(s.front), reach = Math.min(420, page.width * 0.42)
    const mid = { x: (a.left + a.right) / 2, y: (a.top + a.bottom) / 2 }
    const from = { x: mid.x + (page.width / 2 - mid.x) * joined, y: mid.y + (page.height / 2 - mid.y) * joined }
    const at = pointer.current ?? { x: page.left + mid.x - reach * 0.55, y: page.top + mid.y + reach * 0.8 }
    const dx = at.x - page.left - from.x, dy = at.y - page.top - from.y
    const k = Math.min(1, reach / (Math.hypot(dx, dy) || 1)), goal = { x: from.x + dx * k, y: from.y + dy * k }
    if (!s.hasStarted) { s.x = goal.x; s.y = goal.y; s.hasStarted = true }
    const pull = 1 - Math.exp(-dt * 9), grown = 1 - (1 - s.grown) ** 3
    s.x += (goal.x - s.x) * pull
    s.y += (goal.y - s.y) * pull
    ctx.setUniforms({
      solid: part(a), shaded: part(b),
      eye: [s.x, s.y, grown * (0.2 - 0.1 * joined), a.height / TUNED_LINE_PX],
      state: [grown, ease(s.grown), s.front <= 0 ? -999 : -60 + joined * (page.width + page.height * 0.35 + 120), s.time],
    })
    return clock.current.isSeen && idle < 1
  }, [line, solid, shaded, pointer, clock])
}

const keepOnOneLine = (event: KeyboardEvent) => { if (event.key === 'Enter') event.preventDefault() }
const refillWhenEmpty = (event: FocusEvent<HTMLSpanElement>) => { if (!event.currentTarget.textContent?.trim()) event.currentTarget.textContent = 'HTML' }

export function HomeWords() {
  const canvasId = `home-words-${useId()}`
  const supported = useCaptureSupport()
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [isJoined, setJoined] = useState(false)
  const words: Words = { box: useRef(null), line: useRef(null), html: useRef(null), solid: useRef(null), shaded: useRef(null), tag: useRef(null) }
  const clock = useRef({ awake: 0, isJoined: false, isSeen: true, isTouched: false })

  const wake = useCallback(() => {
    clock.current.awake = performance.now()
    if (clock.current.isSeen) requestGpuFrame(canvasId)
  }, [canvasId])
  useEffect(() => { clock.current.isJoined = isJoined; wake() }, [isJoined, wake])
  useEffect(() => {
    if (presentation !== 'scene') return
    const show = (on: boolean) => () => { if (!clock.current.isTouched) setJoined(on) }
    const on = setTimeout(show(true), SHOW_FROM_MS), off = setTimeout(show(false), SHOW_UNTIL_MS)
    return () => { clearTimeout(on); clearTimeout(off) }
  }, [presentation])
  const { box } = words
  useEffect(() => {
    if (!box.current) return
    const seen = new IntersectionObserver(([entry]) => { clock.current.isSeen = entry?.isIntersecting ?? true; if (clock.current.isSeen) wake() })
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [box, wake])

  useInspectorTag(words, wake)
  const onFrame = useWordsFrame(words, useNearPointer(box, wake), clock)
  const size = useLineSize(words.line)
  const press = () => { clock.current.isTouched = true; setJoined((on) => !on) }

  return (
    <div className="home-words" ref={box} data-presentation={supported ? presentation : 'none'}>
      {supported && <SurfaceCanvas id={canvasId} pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }} />}
      <Surface<WordsUniforms> canvasId={canvasId} inScene={supported} size={size} material={wordsMaterial} onFrame={onFrame} onPresentationChange={setPresentation}>
        <h1 ref={words.line} id="home-title" className="home-words-line">
          <span ref={words.html} className="home-words-html" role="textbox" aria-label="HTML" contentEditable="plaintext-only" suppressContentEditableWarning spellCheck={false} autoCapitalize="off" enterKeyHint="done" onKeyDown={keepOnOneLine} onBlur={refillWhenEmpty}>HTML</span>, <span ref={words.solid} className="home-words-part">3D</span>,
          {' '}and <span ref={words.shaded} className="home-words-part">Shaders</span>,
          {' '}<button type="button" aria-pressed={isJoined} disabled={presentation !== 'scene'} onClick={press}>Unified.</button>
        </h1>
      </Surface>
      <div className="home-words-tag" ref={words.tag} aria-hidden><span>span<i /></span></div>
    </div>
  )
}
