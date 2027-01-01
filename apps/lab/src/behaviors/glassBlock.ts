// Glass block — a piece of glass that a finger can stretch by its edges.
//
// The law: the edge under a finger is where the finger is. Everything else about
// the piece answers it: while it lengthens its sides draw in, then it fills out
// again, and its far edge leans after the pull. So it moves as one body.
//
// Every edge follows a place that moves. It aims ahead by that place's speed, so
// a neighbor pushed by a finger keeps up with it and swings only when the push
// changes. A piece that is moved whole follows the same way.
//
// Ownership: GlassSkin gives the lift, the light and the stretch along a path. A
// scene says where each edge belongs. StretchFeel has the numbers for stretching.
import { Channel, GlassSkin, PLACE, type GlassFeel, type GlassPoint, type GlassPose, type GlassSpring } from './glassBody'

export interface GlassBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}
export type GlassEdge = keyof GlassBox
export const EDGES = ['left', 'right', 'top', 'bottom'] as const
const facing = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const

export interface StretchFeel {
  /** An edge that was let go. */
  readonly settle: GlassSpring
  /** An edge that a neighbor pushes, and that comes back. */
  readonly give: GlassSpring
  /** A piece that draws together to a drop. It must not swing through nothing. */
  readonly gather: GlassSpring
  /**
   * How a piece draws in across a stretch. `share` is the part of the stretch it
   * answers with, `most` its limit, both as natural logarithms, and `rate` how
   * fast it fills out again.
   */
  readonly waist: { readonly share: number; readonly most: number; readonly rate: number }
  /** How far the edge across from the finger leans after the pull, as a share of the stretch. */
  readonly lean: number
}

/** What a renderer draws: the box as it stands, with the light and the stretch along its path. */
export interface BlockShape {
  readonly half: GlassPoint
  readonly corner: number
  readonly pose: GlassPose
}

// An edge whose place jumps farther than this in a frame was sent there. It springs
// to it, and does not aim ahead by the jump.
const JUMP = 40
const GRIP: GlassSpring = { rate: 60, ratio: 1 }
/** The share of its speed an edge keeps when it meets another piece. */
const BOUNCE = 0.3

/** One edge and the moving place it follows. */
class Follower {
  readonly channel = new Channel()
  readonly grip = new Channel()
  goal = 0
  private shown = 0
  /** How fast its place moves, in px a second. */
  speed = 0

  constructor(at: number) {
    this.put(at)
  }
  put(at: number) {
    this.channel.set(at)
    this.grip.set(0)
    this.goal = this.shown = at
    this.speed = 0
  }
  /** Whether it has come to its place and all but stopped. */
  get isThere(): boolean {
    return Math.abs(this.channel.value - this.goal) < 1 && Math.abs(this.channel.velocity) < 20
  }
  aim(goal: number, isJump: boolean) {
    this.goal = goal
    if (!isJump && Math.abs(goal - this.shown) < JUMP) return
    this.shown = goal
    this.speed = 0
  }
  step(seconds: number, left: number, spring: GlassSpring, isGripped: boolean): boolean {
    const next = this.shown + (this.goal - this.shown) / left
    this.speed += ((next - this.shown) / seconds - this.speed) * (1 - Math.exp(-seconds / 0.012))
    this.shown = next
    const ahead = (2 * spring.ratio) / spring.rate
    const moves = this.channel.step(next + this.speed * ahead, spring, seconds, PLACE)
    const grips = this.grip.step(isGripped ? 1 : 0, GRIP, seconds)
    return moves || grips || Math.abs(this.speed) > 1
  }
}

/** A finger and the edges it holds. */
export interface GlassGrip {
  readonly finger: GlassPoint
  readonly edges: readonly GlassEdge[]
}
interface Grip {
  readonly edges: readonly GlassEdge[]
  /** From the finger to each edge. */
  readonly offsets: GlassBox
  finger: GlassPoint
}

const along = (edge: GlassEdge): 'x' | 'y' => (edge === 'left' || edge === 'right' ? 'x' : 'y')

export class GlassBlock {
  /** The radius of its corners at rest. */
  corner: number
  /** How round a pull makes it, from 0 to 1. */
  tension = 0
  private readonly edges: Record<GlassEdge, Follower>
  private readonly skin: GlassSkin
  private readonly calmWidth = new Channel()
  private readonly calmHeight = new Channel()
  private hold: readonly Grip[] | null = null
  private wasHeld = false
  private springs: GlassSpring | null = null

  constructor(private readonly feel: GlassFeel, private readonly stretch: StretchFeel, box: GlassBox, corner: number) {
    this.corner = corner
    this.skin = new GlassSkin(feel)
    this.edges = { left: new Follower(box.left), right: new Follower(box.right), top: new Follower(box.top), bottom: new Follower(box.bottom) }
    this.calmWidth.set(Math.log(box.right - box.left))
    this.calmHeight.set(Math.log(box.bottom - box.top))
  }

  get held(): boolean {
    return this.hold !== null
  }
  /** Whether a finger moves the whole piece. */
  get carried(): boolean {
    return this.hold?.length === 1 && this.hold[0]?.edges.length === EDGES.length
  }
  get box(): GlassBox {
    const { left, right, top, bottom } = this.edges
    return { left: left.channel.value, right: right.channel.value, top: top.channel.value, bottom: bottom.channel.value }
  }
  get speed(): GlassBox {
    const { left, right, top, bottom } = this.edges
    // While it springs, its edges run at a speed no finger gave them.
    const of = (edge: Follower) => (this.springs ? edge.speed : edge.channel.velocity)
    return { left: of(left), right: of(right), top: of(top), bottom: of(bottom) }
  }
  private get center(): GlassPoint {
    const { left, right, top, bottom } = this.box
    return { x: (left + right) / 2, y: (top + bottom) / 2 }
  }

  /**
   * Takes hold of some edges, or of all four with one finger to move the piece. Each
   * edge keeps its way to its finger from where `box` has it.
   */
  press(grips: readonly GlassGrip[], { left, right, top, bottom }: GlassBox = this.box) {
    const wasHeld = this.hold !== null
    this.hold = grips.map(({ finger, edges }) => ({ edges, finger, offsets: { left: left - finger.x, right: right - finger.x, top: top - finger.y, bottom: bottom - finger.y } }))
    this.wasHeld = true
    const [first] = grips
    if (first && !wasHeld) this.skin.press({ x: first.finger.x - this.center.x, y: first.finger.y - this.center.y })
  }
  /** Moves the finger of one grip, by its place in the list that took hold. */
  move(finger: GlassPoint, index = 0) {
    const grip = this.hold?.[index]
    if (grip) grip.finger = finger
  }
  /** Springs to the next place it is sent, also under a finger. */
  swell() {
    this.springs = this.stretch.settle
  }
  /** Draws together to a drop. */
  gather() {
    this.springs = this.stretch.gather
  }
  /** Puts the piece at rest in a box at once, for a new layout. */
  put(box: GlassBox, corner: number) {
    this.hold = null
    this.corner = corner
    this.aim(box)
    this.arrive()
  }
  /** Ends every motion where it was going. A finger keeps its hold. */
  arrive() {
    this.springs = null
    for (const edge of EDGES) this.edges[edge].put(this.edges[edge].goal)
    const { left, right, top, bottom } = this.box
    this.calmWidth.set(Math.log(Math.max(1, right - left)))
    this.calmHeight.set(Math.log(Math.max(1, bottom - top)))
  }
  hover(point: GlassPoint) {
    if (!this.hold) this.skin.light({ x: point.x - this.center.x, y: point.y - this.center.y })
  }
  release() {
    this.hold = null
  }

  /** The box the finger asks for. The edges it does not hold stay where they belong. */
  wanted(): GlassBox {
    const at = (edge: GlassEdge) => {
      const grip = this.hold?.find(({ edges }) => edges.includes(edge))
      return grip ? grip.finger[along(edge)] + grip.offsets[edge] : this.edges[edge].goal
    }
    return { left: at('left'), right: at('right'), top: at('top'), bottom: at('bottom') }
  }
  /** Says where the edges belong in this frame. `isJump` sends them there. */
  aim(box: GlassBox, isJump = false) {
    for (const edge of EDGES) this.edges[edge].aim(box[edge], isJump && (this.springs !== null || !this.holds(edge)))
  }
  /** Whether a finger has an edge. */
  holds(edge: GlassEdge): boolean {
    return this.hold?.some(({ edges }) => edges.includes(edge)) === true
  }
  /** Sets an edge in motion, in px a second. */
  flick(edge: GlassEdge, speed: number) {
    this.edges[edge].channel.velocity += speed
  }
  /** Moves an edge that another piece runs into, and turns what is left of its speed back. */
  bump(edge: GlassEdge, by: number) {
    const { channel } = this.edges[edge]
    channel.value += by
    if (channel.velocity * by < 0) channel.velocity *= -BOUNCE
  }
  /** Another piece has pushed it since its own release, so it no longer swings as one let go. */
  yields() {
    if (!this.hold) this.wasHeld = false
  }

  advance(seconds: number, left: number, narrow = 0): boolean {
    const { hold, feel, stretch } = this
    const { carried, springs } = this
    const rest = springs ?? (this.wasHeld ? stretch.settle : stretch.give)
    const moves = EDGES.map((edge) => {
      const isHeld = this.holds(edge)
      return this.edges[edge].step(seconds, left, isHeld && !springs ? feel.hold : rest, isHeld && !carried && !springs)
    })
    if (EDGES.every((edge) => this.edges[edge].isThere)) this.springs = null
    const box = this.box
    const calm = { rate: stretch.waist.rate, ratio: 1 }
    const fills = [
      this.calmWidth.step(Math.log(Math.max(1, box.right - box.left)), calm, seconds),
      this.calmHeight.step(Math.log(Math.max(1, box.bottom - box.top)), calm, seconds),
    ]
    const { speed } = this
    const isStretched = hold !== null && !this.carried
    const isShaping = this.skin.step(seconds, {
      speed: { x: (speed.left + speed.right) / 2, y: (speed.top + speed.bottom) / 2 },
      isHeld: hold !== null,
      narrow,
      stretches: isStretched ? 0 : 1,
    })
    return isShaping || moves.includes(true) || fills.includes(true)
  }

  shape(): BlockShape {
    const { waist, lean } = this.stretch
    const box = this.box
    const width = Math.max(2, box.right - box.left)
    const height = Math.max(2, box.bottom - box.top)
    const wider = Math.log(width) - this.calmWidth.value
    const taller = Math.log(height) - this.calmHeight.value
    const draw = (amount: number) => Math.exp(-waist.most * Math.tanh((waist.share * amount) / waist.most)) - 1
    const grow = this.feel.lift.grow * this.skin.lift
    const more = { x: (width / 2) * (grow + draw(taller)), y: (height / 2) * (grow + draw(wider)) }
    const long = { x: wider * width, y: taller * height }
    /** An edge drawn: grown by the lift and the waist, unless a finger holds it, and leaning after the edge across. */
    const place = (edge: GlassEdge) => {
      const axis = along(edge)
      const out = edge === 'left' || edge === 'top' ? -1 : 1
      const across = this.edges[facing[edge]].grip.value
      const grip = this.edges[edge].grip.value
      return box[edge] + out * (1 - grip) * (more[axis] - across * lean * long[axis])
    }
    const drawn = { left: place('left'), right: place('right'), top: place('top'), bottom: place('bottom') }
    const half = { x: Math.max(1, (drawn.right - drawn.left) / 2), y: Math.max(1, (drawn.bottom - drawn.top) / 2) }
    const center = { x: (drawn.left + drawn.right) / 2, y: (drawn.top + drawn.bottom) / 2 }
    const fingers = this.hold ?? []
    if (fingers.length > 0) {
      const mean = (axis: 'x' | 'y') => fingers.reduce((sum, { finger }) => sum + finger[axis], 0) / fingers.length
      this.skin.light({ x: mean('x') - center.x, y: mean('y') - center.y })
    }
    const most = Math.min(half.x, half.y)
    const resting = Math.min(this.corner * (1 + 2 * grow), most)
    return { half, corner: resting + (most - resting) * this.tension, pose: { ...this.skin.pose(center), size: 1 } }
  }
}
