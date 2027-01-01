// Liquid calendar — a day of meeting rooms in which every meeting is a piece of glass
// you can make, move, stretch, push, join, cut and pop.
//
// The page is the garden, one glass draw over it, and a real button on each piece.
// The names are part of the buttons, above the canvas, so they stay sharp, and a
// stretch makes no new copy of the HTML.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Surface, SurfaceCanvas, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { EMBEDDED } from '../../bareMode'
import { fieldMaterial, type FieldUniforms } from './liquidCalendarField'
import { Ground, RoomNames } from './LiquidCalendarGround'
import { Hands } from './liquidCalendarHands'
import { CANVAS, RoomsScene, type Booked } from './liquidCalendarScene'
import type { Piece } from './liquidCalendarPieces'
import { planOf, type PlanView } from './liquidCalendarView'
import './liquidCalendar.css'

// Long enough to see the plan at rest first.
const STIRS_AFTER_MS = 900

interface MeetingProps {
  readonly scene: RoomsScene
  readonly hands: Hands
  readonly piece: Piece
  readonly name: string
}
function Meeting({ scene, hands, piece, name }: MeetingProps) {
  const isBead = piece.state === 'bead'
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      return scene.remove(piece)
    }
    const x = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    const y = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    if (!x && !y) return
    event.preventDefault()
    scene.step(piece, x, y, event.shiftKey)
  }
  // A press has done its work by the time it clicks. A click with no press before it comes from a key or a screen reader.
  const click = (event: { readonly detail: number }) => {
    if (event.detail > 0) return
    if (isBead) scene.restore(piece)
    else scene.cut(piece)
  }
  return (
    <button
      type="button"
      className="lc-meeting"
      aria-label={name}
      aria-keyshortcuts={isBead ? undefined : 'Enter Delete ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight'}
      ref={(node) => {
        piece.node = node
        if (!node || !piece.wantsFocus) return
        piece.wantsFocus = false
        node.focus()
      }}
      onKeyDown={key}
      onClick={click}
      onPointerDown={(event) => {
        if (event.button === 0) hands.press(piece, event.nativeEvent)
      }}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse' && !piece.hold) hands.hover(piece, event.nativeEvent)
      }}
      onPointerLeave={() => hands.hover(piece, null)}
    >
      <span className="lc-name" ref={(node) => { piece.name = node }}>{piece.title}</span>
      <span className="lc-time" ref={(node) => { piece.time = node; piece.shownTime = '' }} />
    </button>
  )
}

function Plan({ view }: { readonly view: PlanView }) {
  const [booked, book] = useState<readonly Booked[]>([])
  const [scene] = useState(() => new RoomsScene(view, book))
  const [hands] = useState(() => new Hands(scene))
  const stage = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'preparing' | 'scene' | 'unavailable'>('preparing')
  const report = useCallback(({ presentation, supported }: SurfaceStatus) => {
    setState(presentation === 'scene' ? 'scene' : supported ? 'preparing' : 'unavailable')
  }, [])
  const draw = useCallback((ctx: SurfaceFrameContext<FieldUniforms>) => scene.draw(ctx), [scene])
  const isShown = state === 'scene'

  useLayoutEffect(() => {
    if (scene.view !== view) hands.putDown()
    scene.resize(view)
  }, [scene, hands, view])
  useLayoutEffect(() => {
    scene.report()
    return stage.current ? hands.watch(stage.current) : undefined
  }, [scene, hands])
  useLayoutEffect(() => scene.cover(), [scene, booked, view])
  useLayoutEffect(() => scene.setDrawn(isShown), [scene, isShown])
  useEffect(() => {
    if (!isShown) return
    const timer = window.setTimeout(() => scene.stir(), STIRS_AFTER_MS)
    return () => clearTimeout(timer)
  }, [scene, isShown])

  const pressGround = (event: PointerEvent) => {
    if (event.button === 0) hands.pressGround(event.nativeEvent, event.currentTarget)
  }
  const makeByKey = (event: { readonly detail: number }) => {
    const piece = event.detail > 0 ? null : scene.make()
    if (piece) piece.wantsFocus = true
  }
  const { w, h } = view
  const paper = <Ground view={view} />
  return (
    <div className="lc-plan" data-state={state} data-wide={view.isWide} ref={stage} style={{ width: w, height: h }}>
      <SurfaceCanvas id={CANVAS} pointerMode="surfaces" style={{ width: w, height: h, overflow: 'hidden' }} frameloop="demand">
        <Surface inScene exclusive={false} size={[w, h]} pointerEvents="none" renderOrder={1}>{paper}</Surface>
        <div className="lc-glass">
          <Surface inScene size={[1, 1]} pointerEvents="none" renderOrder={2} material={fieldMaterial} onFrame={draw} resolution={1} onStatusChange={report}>
            <div style={{ width: 1, height: 1 }} />
          </Surface>
        </div>
      </SurfaceCanvas>
      <div className="lc-page">{paper}</div>
      <button type="button" className="lc-open" aria-label="New meeting" onPointerDown={pressGround} onClick={makeByKey} />
      {booked.map(({ piece, name }) => <Meeting key={piece.id} scene={scene} hands={hands} piece={piece} name={name} />)}
    </div>
  )
}

export function LiquidCalendarApp() {
  const page = useRef<HTMLElement>(null)
  const [size, measure] = useState<{ readonly w: number; readonly h: number }>()
  const view = useMemo(() => size && planOf(size.w, size.h), [size])
  useLayoutEffect(() => {
    const node = page.current
    if (!node) return
    const read = () => {
      const { clientWidth: w, clientHeight: h } = node
      if (w > 0 && h > 0) measure((known) => (known?.w === w && known.h === h ? known : { w, h }))
    }
    const observer = new ResizeObserver(read)
    observer.observe(node)
    read()
    return () => observer.disconnect()
  }, [])
  return (
    <main
      className="lc"
      ref={page}
      data-embedded={EMBEDDED || undefined}
      style={{ scrollPaddingTop: view?.top }}
      onScroll={({ currentTarget }) => { currentTarget.dataset.scrolled = String(currentTarget.scrollTop > 0) }}
    >
      {view && <RoomNames view={view} />}
      {view && <Plan view={view} />}
    </main>
  )
}
