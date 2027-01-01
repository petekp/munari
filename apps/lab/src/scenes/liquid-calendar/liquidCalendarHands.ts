// Hands — what a finger on the plan does, by where it lands and how it starts.
//
// The law: a finger on a meeting holds it. A finger on the ground between meetings
// waits. If it runs sideways it cuts. If it stays or is lifted it makes a meeting
// and holds it. If it runs up or down, the browser scrolls and takes the press
// back. Two fingers on one meeting hold an edge each, and two meetings can be held
// at once.
//
// The browser has to know what it may do with a touch before it starts. A meeting
// keeps every touch. The ground leaves the browser up, down and pinch, which
// liquidCalendar.css says, and keeps sideways. Inside a page that scrolls, such as
// the home page, meetings leave them too: a phone shows little but meetings there,
// and a finger would find no place to scroll from. A finger on one then waits as on
// the ground, and holds it once it stays or runs sideways.
//
// Ownership: followPress ends every press. RoomsScene moves the pieces.
import { followPress } from '@petepetrash/munari/gpu'
import { EMBEDDED } from '../../bareMode'
import type { GlassPoint } from '../../behaviors/glassBody'
import { EDGES, type GlassBox, type GlassEdge } from '../../behaviors/glassBlock'
import type { Finger, Piece } from './liquidCalendarPieces'
import type { RoomsScene } from './liquidCalendarScene'
import { Swipe } from './liquidCalendarSwipe'

// How deep a finger finds the edge: a fingertip, and a mouse.
const EDGE = { touch: 18, mouse: 10 }
// A scroll moves within this time. A finger that has not is there to make a meeting.
const WAITS_MS = 200
/** How far a finger may shift and still be waiting, in px. */
const STILL = 8
// Two fingers closer than this along an axis move the meeting that way and don't stretch it, in px.
const APART = 28
// A meeting can be smaller than two fingertips. The second finger may land this far beside it, in px.
const BESIDE = 40

const nothing = () => {}

/** One press. What it does can change while it lasts. */
interface Press extends Finger {
  move(): void
  end(isReleased: boolean): void
}

/** Which edges each of two fingers holds: along each axis the lower one has the low edge. */
function shareEdges(a: GlassPoint, b: GlassPoint): readonly [GlassEdge[], GlassEdge[]] {
  const edges: readonly [GlassEdge[], GlassEdge[]] = [[], []]
  for (const [axis, low, high] of [['x', 'left', 'right'], ['y', 'top', 'bottom']] as const) {
    const apart = b[axis] - a[axis]
    edges[apart < 0 && apart <= -APART ? 1 : 0].push(low)
    edges[apart >= APART ? 1 : 0].push(high)
  }
  return edges
}

export class Hands {
  private stage: Element | null = null
  /** The press that waits or cuts. */
  private loose: Press | null = null
  private isCutting = false
  constructor(private readonly scene: RoomsScene) {}

  /**
   * Keeps the browser from scrolling and zooming while a finger does something here, and
   * calls that off on Escape. The window hears the key, because a press on the ground
   * focuses no meeting and Safari focuses no button that is pressed. Returns how to stop.
   */
  watch(stage: Element): () => void {
    this.stage = stage
    const keep = (event: Event) => {
      if (this.isBusy && event.cancelable) event.preventDefault()
    }
    const escape = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') this.cancelAll()
    }
    stage.addEventListener('touchmove', keep, { passive: false })
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('keydown', escape)
      stage.removeEventListener('touchmove', keep)
      this.cancelAll()
      this.stage = null
    }
  }
  private get isBusy(): boolean {
    return this.isCutting || this.scene.pieces.some(({ hold }) => hold !== null)
  }
  private at({ clientX, clientY }: PointerEvent): GlassPoint {
    const box = this.stage?.getBoundingClientRect()
    return { x: clientX - (box?.x ?? 0), y: clientY - (box?.y ?? 0) }
  }

  /** Follows a press from its start. It does nothing until its `move` and `end` are set. */
  private follow(start: PointerEvent, captor: Element | null): Press {
    const press: Press = { at: this.at(start), cancel: nothing, move: nothing, end: nothing }
    const followed = followPress(start, {
      move: (event) => {
        press.at = this.at(event)
        press.move()
      },
      end: (up) => {
        if (up) press.at = this.at(up)
        press.end(up !== null)
      },
    })
    press.cancel = () => followed.cancel()
    if (captor) followed.capture(captor)
    return press
  }

  // ── On a meeting ───────────────────────────────────────────────────────────
  /** The edges under a point, or none in the middle. */
  private edgesAt(piece: Piece, point: GlassPoint, isTouch: boolean): GlassEdge[] {
    const { left, right, top, bottom } = piece.block.box
    const deep = isTouch ? EDGE.touch : EDGE.mouse
    const across = Math.min(deep, (right - left) * 0.3)
    const down = Math.min(deep, (bottom - top) * 0.3)
    const far = { left: point.x - left - across, right: right - point.x - across, top: point.y - top - down, bottom: bottom - point.y - down }
    return EDGES.filter((edge) => far[edge] < 0)
  }
  hover(piece: Piece, event: PointerEvent | null) {
    piece.isOver = event !== null
    this.scene.wake()
    if (!event) return
    const point = this.at(event)
    piece.block.hover(point)
    if (piece.node) piece.node.style.cursor = piece.state === 'there' ? this.cursorAt(piece, point) : 'pointer'
  }
  private cursorAt(piece: Piece, point: GlassPoint): string {
    const edges = this.edgesAt(piece, point, false)
    const isAcross = edges.includes('left') || edges.includes('right')
    const isDown = edges.includes('top') || edges.includes('bottom')
    if (isAcross && isDown) return edges.includes('left') === edges.includes('top') ? 'nwse-resize' : 'nesw-resize'
    return isAcross ? 'ew-resize' : isDown ? 'ns-resize' : 'grab'
  }

  press(piece: Piece, start: PointerEvent) {
    if (piece.state === 'leaving') return
    const press = this.follow(start, piece.node)
    if (piece.hold) return this.join(piece, press)
    const isTouch = start.pointerType === 'touch'
    const from = press.at
    if (EMBEDDED && isTouch) this.wait(press, isTouch, () => this.pick(piece, press, from, isTouch))
    else this.pick(piece, press, from, isTouch)
  }
  private pick(piece: Piece, press: Press, from: GlassPoint, isTouch: boolean) {
    if (piece.state === 'leaving' || piece.hold) return
    // A bead swells into its meeting under the finger.
    const going = piece.state === 'bead' ? this.scene.restore(piece) : undefined
    if (going === null) return
    const edges = going ? [] : this.edgesAt(piece, from, isTouch)
    this.hold(piece, press, edges.length > 0 ? edges : EDGES, { box: going, isNew: false })
  }

  private hold(piece: Piece, press: Press, edges: readonly GlassEdge[], { box, isNew }: { readonly box?: GlassBox; readonly isNew: boolean }) {
    const before = this.scene.placeOf(piece)
    this.scene.take(piece, { sides: new Map(), passes: true, fingers: [press], before, isNew }, [{ finger: press.at, edges }], box)
    this.attach(piece, press)
  }
  private attach(piece: Piece, press: Press) {
    press.move = () => {
      piece.block.move(press.at, piece.hold?.fingers.indexOf(press))
      this.scene.wake()
    }
    press.end = (isReleased) => {
      const { hold } = piece
      if (!hold?.fingers.includes(press)) return
      press.move()
      const others = hold.fingers.filter((finger) => finger !== press)
      const [other] = others
      // A meeting that two fingers squeezed away stays away when the first one leaves.
      if (isReleased && other && piece.state === 'there') {
        hold.fingers = others
        return this.scene.take(piece, hold, [{ finger: other.at, edges: EDGES }])
      }
      this.scene.letGo(piece, hold, { isReleased })
      for (const finger of others) finger.cancel()
    }
  }
  /** A second finger on a held meeting. The two hold an edge each. */
  private join(piece: Piece, press: Press) {
    const { hold } = piece
    const [first] = hold?.fingers ?? []
    if (!hold || !first || hold.fingers.length > 1 || piece.state !== 'there') return
    hold.fingers = [first, press]
    const [own, added] = shareEdges(first.at, press.at)
    this.scene.take(piece, hold, [{ finger: first.at, edges: own }, { finger: press.at, edges: added }])
    this.attach(piece, press)
  }

  // ── On the ground ──────────────────────────────────────────────────────────
  pressGround(start: PointerEvent, ground: Element) {
    const press = this.follow(start, ground)
    const { at: from } = press
    const beside = this.scene.pieces.find(({ hold, block: { box: { left, right, top, bottom } } }) => hold?.fingers.length === 1
      && from.x > left - BESIDE && from.x < right + BESIDE && from.y > top - BESIDE && from.y < bottom + BESIDE)
    if (beside) return this.join(beside, press)
    this.wait(press, start.pointerType === 'touch', () => {
      const piece = this.scene.make(from)
      if (piece) this.hold(piece, press, EDGES, { box: this.scene.boxOf(piece), isNew: true })
    }, (stop) => this.swipe(press, from, stop))
  }
  /** Lets a press do its work once it stays, is lifted or runs sideways, unless sideways means something else. */
  private wait(press: Press, isTouch: boolean, work: () => void, runSideways?: (stop: () => void) => void) {
    // Two fingers that wait are the browser's pinch.
    if (this.loose) return this.loose.cancel()
    this.loose = press
    const from = press.at
    const stop = () => {
      clearTimeout(timer)
      this.loose = null
      this.isCutting = false
    }
    const start = () => {
      stop()
      press.move = nothing
      press.end = nothing
      work()
    }
    const timer = setTimeout(start, WAITS_MS)
    press.move = () => {
      const [x, y] = [Math.abs(press.at.x - from.x), Math.abs(press.at.y - from.y)]
      if (Math.hypot(x, y) < STILL) return
      clearTimeout(timer)
      const isSideways = x > y
      if (isSideways && runSideways) return runSideways(stop)
      // A touch that runs up or down is the browser's scroll. A mouse has no such drag.
      if (isSideways || !isTouch) return start()
      press.move = nothing
      press.end = stop
    }
    press.end = (isReleased) => {
      if (!isReleased) return stop()
      start()
      press.end(true)
    }
  }
  private swipe(press: Press, from: GlassPoint, stop: () => void) {
    const swipe = new Swipe(from)
    this.isCutting = true
    const light = (isOn: boolean) => {
      for (const piece of this.scene.pieces) {
        const isIn = isOn && swipe.isIn(piece.id)
        if (isIn) piece.block.hover(press.at)
        piece.isOver = isIn
      }
      this.scene.wake()
    }
    press.move = () => {
      const whole = this.scene.pieces.filter(({ hold, state }) => hold === null && state === 'there')
      for (const { id, y } of swipe.move(press.at, whole.map(({ id: of, block: { box } }) => ({ id: of, box })))) {
        const piece = whole.find((item) => item.id === id)
        if (piece) this.scene.cut(piece, y)
      }
      light(true)
    }
    press.end = () => {
      stop()
      light(false)
    }
    press.move()
  }

  // ── Ending ─────────────────────────────────────────────────────────────────
  /** Calls off what every finger does. A held meeting goes back where it was. */
  cancelAll() {
    this.loose?.cancel()
    for (const { hold } of this.scene.pieces) hold?.fingers[0]?.cancel()
  }
  /** Puts down every held meeting where it is. The page under the fingers is about to change. */
  putDown() {
    this.loose?.cancel()
    for (const piece of this.scene.pieces) {
      const { hold } = piece
      if (!hold) continue
      this.scene.letGo(piece, hold, { isReleased: true, isThrown: false })
      for (const finger of hold.fingers) finger.cancel()
    }
  }
}
