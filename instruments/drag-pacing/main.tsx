// The page half of the drag-pacing probe — a card with a slider in a three.js
// scene that never stops moving, and a scripted hand that drags the slider.
//
// The page runs itself and posts its result, so it needs no driver and also
// runs in a Safari window opened by hand.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { addAfterEffect, addEffect, useFrame } from '@react-three/fiber'
import type { Mesh, MeshBasicMaterial } from 'three'
import { Surface, SurfaceCanvas, useCaptureFrame, useCaptureStatus, useElementCapture, type CaptureHandle } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

enableSnapdomCapture({ always: true })

type Pace = (startedAt: number, finishedAt: number) => number

const query = new URLSearchParams(window.location.search)
const CARDS = {
  small: { cells: 0, columns: 1, width: 320 },
  medium: { cells: 32, columns: 4, width: 960 },
  heavy: { cells: 96, columns: 4, width: 960 },
  large: { cells: 200, columns: 8, width: 1200 },
  huge: { cells: 400, columns: 10, width: 1400 },
} satisfies Record<string, { cells: number; columns: number; width: number }>
const isCard = (name: string): name is keyof typeof CARDS => name in CARDS
const named = query.get('card') ?? 'small'
if (!isCard(named)) throw new Error(`no card is called ${named}`)
const card = named
/** What drags: `slider` and `selection` with events from the page, `mouse` and `finger` with the driver's trusted input. */
const drag = query.get('drag') ?? 'slider'
const { cells, columns, width } = CARDS[card]
/** `surface` lifts the card into the scene. `element` leaves it on the page and draws a `useElementCapture` of it. */
const subject = query.get('subject') === 'element' ? 'element' : 'surface'
const rounds = Number(query.get('rounds') ?? 4)
const readsPixels = query.has('pixels')

/** When a change may be captured, by the last capture's start and end. `built` is the library's own rule. */
const PACES = {
  built: null,
  gap: (_, finishedAt) => finishedAt + 150,
  selection: (startedAt, finishedAt) => Math.max(startedAt + 110, finishedAt + (finishedAt - startedAt)),
  cost: (startedAt, finishedAt) => finishedAt + (finishedAt - startedAt),
  over2: (startedAt, finishedAt) => finishedAt + Math.min(150, 2 * Math.max(0, finishedAt - startedAt - 8)),
  frame: (_, finishedAt) => finishedAt,
} satisfies Record<string, Pace | null>
const isPace = (name: string): name is keyof typeof PACES => name in PACES
const arms = (query.get('arms') ?? 'gap,built,frame').split(',').filter(isPace)

/** `handAt` is when the hand last moved, and `readAt` when the picture on show read the page. */
interface Frame { time: number; hand: number; handAt: number; shown: number; readAt: number; pixels: number | null; moving: boolean }
interface Capture { startedAt: number; finishedAt: number; moving: boolean }
interface DispatchDrift { maxDriftMs: number; lateDispatches: number; dispatches: number; startDelayMs: number }
interface MoveRecord { value: number; intendedAt: number; deliveredAt: number; moving: boolean }
/** `settledMs` is the time from the release to a picture made after it, and `missedBy` how far that picture is from the content. */
interface Block { arm: string; round: number; frames: Frame[]; moves?: MoveRecord[]; captures: Capture[]; settledMs: number | null; missedBy: number; dispatchDrift?: DispatchDrift }

let pace: Pace | null = null
let read = { value: 0, at: 0 }
let shown = read
let hand = { value: 0, at: 0, moving: false }
let block: Block | null = null
/** When the hand last put the slider at each value. */
const placedAt = new Map<number, number>()

// The page keeps a copy of the card in its slot, so a query could find the copy's slider.
let live: HTMLInputElement | null = null
const slider = () => {
  if (!live) throw new Error('the page has no slider')
  return live
}

declare global {
  var __moveHand: ((drag: string, phase: string, x: number, y: number) => Promise<void>) | undefined
  var __dragPacing: { dueAt: (startedAt: number, finishedAt: number) => number | null; read: (content: HTMLElement) => void; landed: (startedAt: number, finishedAt: number) => void } | undefined
}
globalThis.__dragPacing = {
  dueAt: (startedAt, finishedAt) => pace?.(startedAt, finishedAt) ?? null,
  read: (content) => {
    if (subject === 'surface') {
      read = { value: valueNow(), at: performance.now() }
      return
    }
    // The capture reads a copy, which is as old as the hand's last move to the copy's value.
    const copied = content.querySelector<HTMLInputElement>('.slider')?.valueAsNumber ?? NaN
    read = { value: copied, at: placedAt.get(copied) ?? 0 }
  },
  landed: (startedAt, finishedAt) => {
    shown = read
    block?.captures.push({ startedAt, finishedAt, moving: hand.moving })
  },
}

const SWEEP_MS = 800
const REST_MS = 350
const QUIET_MS = 600
/** Where the thumb is let go. The last sweep passes it, so only a picture taken after the release shows it. */
const LET_GO_AT = 37.25
/** How far into a frame the hand's move arrives. */
const INPUT_AFTER_MS = 8

const setSliderValue = (value: number) => {
  const input = slider()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, String(value))
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const point = (type: string, target: EventTarget, buttons: number) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, pointerId: 41, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons }))

const WORDS = 100
/** The drag's place: the slider's value, or how far the selection reaches into the text. */
const valueNow = () => drag === 'selection' ? ((document.getSelection()?.focusOffset ?? 0) / WORDS) * 100 : slider().valueAsNumber

let activeCleanup: (() => void) | null = null
let driverChain: Promise<void> = Promise.resolve()

const recordDelivery = (targetBlock: Block | null, value: number, intendedAt: number, deliveredAt: number, isMoving: boolean) => {
  hand = { value, at: deliveredAt, moving: isMoving }
  if (drag !== 'selection') placedAt.set(valueNow(), deliveredAt)
  if (!targetBlock) return
  targetBlock.moves?.push({ value, intendedAt, deliveredAt, moving: isMoving })
  if (targetBlock.dispatchDrift) {
    const drift = Math.max(0, deliveredAt - intendedAt)
    targetBlock.dispatchDrift.dispatches += 1
    if (drift > targetBlock.dispatchDrift.maxDriftMs) targetBlock.dispatchDrift.maxDriftMs = drift
    if (drift > INPUT_AFTER_MS) targetBlock.dispatchDrift.lateDispatches += 1
  }
}

/** Moves the hand. A driver's own mouse or finger does it with trusted input; the page does it with events of its own. */
const moveTo = (value: number, phase: 'down' | 'move' | 'up', intendedAt: number, isMoving: boolean) => {
  const targetBlock = block
  if (drag === 'mouse' || drag === 'finger') {
    const driver = globalThis.__moveHand
    if (!driver) {
      fail(`trusted drag mode "${drag}" requires window.__moveHand driver`)
      return
    }
    const track = slotSlider()
    const x = track.left + 14 + (value / 100) * (track.width - 28)
    const y = track.y
    driverChain = driverChain.then(async () => {
      await driver(drag, phase, x, y)
      recordDelivery(targetBlock, value, intendedAt, performance.now(), isMoving)
    }).catch((err: Error) => { fail(String(err)) })
    return
  }
  if (phase === 'down') point('pointerdown', slider(), 1)
  if (phase === 'move') point('pointermove', document, 1)
  if (drag === 'selection') {
    const text = slider().closest('.card')?.querySelector('p')?.firstChild
    if (!text) throw new Error('the page has no text')
    document.getSelection()?.setBaseAndExtent(text, 0, text, Math.round((value / 100) * WORDS))
  } else {
    setSliderValue(value)
  }
  if (phase === 'up') point('pointerup', slider(), 0)
  recordDelivery(targetBlock, value, intendedAt, performance.now(), isMoving)
}

/** Where the hand is `ms` into a drag: across, a rest, back, a rest. Null once it lets go. */
function handAt(ms: number): { value: number; moving: boolean } | null {
  const ease = (share: number) => 100 * (0.5 - Math.cos(Math.PI * share) / 2)
  if (ms < SWEEP_MS) return { value: ease(ms / SWEEP_MS), moving: true }
  if (ms < SWEEP_MS + REST_MS) return { value: 100, moving: false }
  if (ms < 2 * SWEEP_MS + REST_MS) return { value: 100 - ease((ms - SWEEP_MS - REST_MS) / SWEEP_MS), moving: true }
  // Lets go while it still moves the thumb, so the last place needs a picture of its own.
  return null
}

const strip = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
/** The thumb's middle on the scene canvas, as a slider value. */
function thumbOnCanvas(canvas: HTMLCanvasElement, row: { left: number; width: number; y: number }): number | null {
  if (!strip) return null
  const scale = canvas.width / canvas.clientWidth
  const [left, width] = [Math.round(row.left * scale), Math.round(row.width * scale)]
  strip.canvas.width = width
  strip.canvas.height = 1
  strip.drawImage(canvas, left, Math.round(row.y * scale), width, 1, 0, 0, width, 1)
  const { data } = strip.getImageData(0, 0, width, 1)
  let [sum, count] = [0, 0]
  for (let x = 0; x < width; x++) if ((data[x * 4] ?? 0) > 180 && (data[x * 4 + 1] ?? 255) < 90) { sum += x + 0.5; count++ }
  return count ? ((sum / count / scale - 14) / (row.width - 28)) * 100 : null
}

/** The slider's box on the canvas. */
const slotSlider = () => {
  const [content, slot] = [slider().closest('.card'), document.querySelector('#slot')]
  if (!content || !slot) throw new Error('the page is not built')
  const [box, track, page] = [content.getBoundingClientRect(), slider().getBoundingClientRect(), slot.getBoundingClientRect()]
  return { left: page.left + track.left - box.left, width: track.width, y: page.top + track.top - box.top + track.height / 2 }
}

function runBlocks(finish: (blocks: Block[]) => void) {
  const blocks: Block[] = []
  // The first block pays for code that loads once, so it is thrown away.
  const order = [{ arm: arms[0] ?? 'gap', round: -1 }, ...Array.from({ length: rounds }, (_, round) => arms.map((_, i) => ({ arm: arms[(i + round) % arms.length] ?? 'gap', round }))).flat()]
  const canvas = document.querySelector('canvas')
  if (!canvas) throw new Error('the page is not built')
  const row = slotSlider()
  let startedAt = performance.now() + 1000
  let blockStartedAt = startedAt
  let nextDispatchAt = startedAt
  let isDown = false
  let releasedAt = 0
  let index = 0
  const moveHand = () => {
    const now = performance.now()
    if (now < startedAt) return
    if (!block) {
      const next = order[index]
      if (!next) return
      pace = PACES[next.arm]
      blockStartedAt = now
      nextDispatchAt = now
      block = {
        ...next,
        frames: [],
        moves: [],
        captures: [],
        settledMs: null,
        missedBy: 0,
        dispatchDrift: { maxDriftMs: 0, lateDispatches: 0, dispatches: 0, startDelayMs: Math.max(0, now - startedAt) },
      }
      moveTo(0, 'down', blockStartedAt, true)
      isDown = true
    }
    if (!isDown) return
    const intendedAt = nextDispatchAt
    nextDispatchAt += INPUT_AFTER_MS
    const place = handAt(now - blockStartedAt)
    const isMoving = place?.moving === true
    if (place) {
      moveTo(place.value, 'move', intendedAt, isMoving)
      return
    }
    moveTo(LET_GO_AT, 'move', intendedAt, false)
    moveTo(LET_GO_AT, 'up', intendedAt, false)
    isDown = false
    releasedAt = 0
    const releasingBlock = block
    void driverChain.then(() => {
      if (block === releasingBlock) releasedAt = performance.now()
    })
  }
  // Drive hand movement on an independent wall-clock interval so a stalled
  // render loop cannot silently throttle input dispatch cadence.
  const handTimer = window.setInterval(moveHand, INPUT_AFTER_MS)
  const stopShown = addAfterEffect((time) => {
    if (!block) return
    const now = performance.now()
    block.frames.push({ time, hand: hand.value, handAt: hand.at, shown: shown.value, readAt: shown.at, pixels: readsPixels ? thumbOnCanvas(canvas, row) : null, moving: hand.moving })
    if (isDown || releasedAt === 0) return
    if (block.settledMs === null && shown.at >= hand.at) block.settledMs = now - releasedAt
    if (now - releasedAt < QUIET_MS) return
    if (!block.frames.some((frame) => frame.moving)) {
      fail(`block ${block.arm} round ${block.round} recorded zero moving frames`)
      return
    }
    block.missedBy = Math.abs(shown.value - valueNow())
    if (block.round >= 0) blocks.push(block)
    block = null
    index++
    startedAt = now + 100
    if (index === order.length) {
      cleanup()
      void driverChain.then(() => finish(blocks))
    }
  })
  const cleanup = () => {
    window.clearInterval(handTimer)
    stopShown()
    clearInterval(watch)
    if (activeCleanup === cleanup) activeCleanup = null
  }
  activeCleanup = cleanup
}

function Spinner({ x }: { x: number }) {
  const mesh = useRef<Mesh>(null)
  useFrame((_, delta) => { mesh.current?.rotation.set(mesh.current.rotation.x + delta, mesh.current.rotation.y + delta * 0.7, 0) })
  return (
    <mesh ref={mesh} position={[x, -0.6, 0]}>
      <torusKnotGeometry args={[0.35, 0.12, 128, 24]} />
      <meshStandardMaterial color="#7cc4ff" />
    </mesh>
  )
}

function Card() {
  const [level, setLevel] = useState(0)
  return (
    <div className="card" style={{ width }}>
      <div className="head"><span>Level</span><output>{Math.round(level)}</output></div>
      <input ref={(input) => { live = input }} className="slider" type="range" min="0" max="100" step="0.01" value={level} aria-label="Level" onChange={(event) => setLevel(event.currentTarget.valueAsNumber)} />
      {drag === 'selection' && <p>{'The quick brown fox jumps over the lazy dog while the band plays on and the lamps burn low in the hall tonight.'}</p>}
      {cells > 0 && <div className="rows" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>{Array.from({ length: cells }, (_, i) => <div className="cell" key={i}><span>Channel {i + 1}</span><i /><b>{(i * 37) % 100}%</b></div>)}</div>}
    </div>
  )
}

function CapturedCard({ capture }: { capture: CaptureHandle }) {
  const frames = useCaptureFrame(capture)
  const mesh = useRef<Mesh>(null)
  const material = useRef<MeshBasicMaterial>(null)
  useFrame(() => {
    const frame = frames.get()
    if (!frame || !mesh.current || !material.current) return
    mesh.current.scale.set(3, (3 * frame.height) / frame.width, 1)
    if (material.current.map === frame.texture) return
    material.current.map = frame.texture
    material.current.needsUpdate = true
  })
  return <mesh ref={mesh} position={[1.5, 1, 0]}><planeGeometry /><meshBasicMaterial ref={material} transparent premultipliedAlpha /></mesh>
}

function ElementCard({ capture, onReady }: { capture: ReturnType<typeof useElementCapture>; onReady: () => void }) {
  const { status } = useCaptureStatus(capture)
  useEffect(() => { if (status === 'ready') onReady() }, [status, onReady])
  return <div ref={capture.ref} style={{ width }}><Card /></div>
}

function App() {
  const capture = useElementCapture()
  const started = useRef(false)
  const start = () => {
    if (started.current) return
    started.current = true
    lifted = true
    runBlocks((blocks) => {
      const result = { card, subject, drag, rounds, agent: navigator.userAgent, scale: devicePixelRatio, size: [innerWidth, innerHeight], hidden: document.hidden, blocks }
      void fetch('/result', { method: 'POST', body: JSON.stringify(result) }).then(() => { document.title = 'done' })
    })
  }
  return (
    <>
      <div id="slot" style={{ position: 'fixed', left: 20, top: 20 }}>
        {subject === 'element' ? <ElementCard capture={capture} onReady={start} />
          : <Surface inScene onPresentationChange={(presentation) => { if (presentation === 'scene') start() }}><Card /></Surface>}
      </div>
      <SurfaceCanvas frameloop="always" style={{ position: 'fixed', inset: 0 }}>
        <ambientLight intensity={0.6} />
        <directionalLight position={[2, 4, 5]} intensity={2} />
        {subject === 'element' && <CapturedCard capture={capture} />}
        {[-3, -1.5, 0, 1.5, 3].map((x) => <Spinner key={x} x={x} />)}
      </SurfaceCanvas>
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
let hasFailed = false
const fail = (why: string) => {
  if (hasFailed) return
  hasFailed = true
  activeCleanup?.()
  clearInterval(watch)
  void fetch('/result', { method: 'POST', body: JSON.stringify({ error: why }) })
}
window.addEventListener('error', (event) => { fail(event.message) })
window.addEventListener('unhandledrejection', (event) => { fail(String(event.reason)) })

const STALL_MS = 15_000
let lastFrameAt = performance.now()
let lifted = false
addEffect(() => { lastFrameAt = performance.now() })
const watch = setInterval(() => {
  if (document.title === 'done') clearInterval(watch)
  else if (performance.now() - lastFrameAt > STALL_MS) fail(`the scene drew no frame for ${STALL_MS} ms: visibility ${document.visibilityState}, focus ${document.hasFocus()}, lifted ${lifted}`)
}, 1000)
createRoot(root).render(<App />)
