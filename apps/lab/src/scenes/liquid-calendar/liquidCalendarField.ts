// Glass field — many rounded pieces of glass in one draw.
//
// The law: a pixel reads four pieces, whatever their number. A glass draw can't
// see another one, so pieces that flow together share a draw. The page lays a
// grid of cells over the plan and writes the four nearest pieces into each cell,
// so the cost follows the pixels and not the pieces, and the shader has no loop
// (platform.md #66).
//
// Two pieces blend only as far as their pair allows. So two meetings at the same
// hour become one body while a third that lies as close keeps its own edge.
//
// Ownership: liquidCalendarScene.ts moves the pieces and says which pairs join.
import { unlitSurfaceManifest, type MaterialManifest, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import type { GlassPoint, GlassPose } from '../../behaviors/glassBody'
import { glassOptics } from '../../behaviors/glassOptics'

/** One piece: a rounded box around its center, in px. */
export interface FieldPiece {
  readonly half: GlassPoint
  readonly corner: number
  readonly pose: GlassPose
  /** How much a pointer over it lights it, from 0 to 1. */
  readonly over: number
}

/** How the glass looks. A width or a depth is a share of a piece's radius, and its limit in px. */
const LOOK = {
  /** The width of the curved edge. */
  shoulder: [0.8, 28],
  /** How far the edge bends what lies under it. */
  depth: [1.1, 46],
  frost: 0,
  dispersion: 0.35,
  sheen: 0.95,
  caustic: 0.32,
  shadow: 0.7,
  /** A drop is a clear ball. It shows its surroundings turned over: how far it sees at its middle and how much farther at its edge, in radii, and its veil and spread of colors. */
  drop: [0.95, 2.1, 0.03, 0.05],
  /** A color laid into the glass, [red, green, blue, amount]. White names need 4.5:1 on it while a finger clears and lights the glass. */
  veil: [0.17, 0.38, 0.395, 0.56],
  /** A finger's light on the glass around the piece it holds: how far it falls to a quarter, in px, its strength on the edges that face it, on the far edges it comes out of, and inside. More inside, and a time beside a held meeting falls under 4.5:1. */
  light: [160, 1.1, 0.6, 0.12],
}
/** The fingers whose light reaches other pieces: one on each hand. */
const LIGHTS = 2

export const MOST_PIECES = 40
// The index of the piece that stands for none. It lies far outside the plan.
const NONE = MOST_PIECES
const MOST_CELLS = 4096
// Half-hour meetings lie close together in both directions. In a cell much larger than this, a fifth one could show,
// and the glass would break off at the cell's side.
const SMALLEST_CELL = 13
/** Half the longer side, in px, of a piece that is all drop, and of one that is none. The narrowest meeting is wider. */
const DROP = { all: 20, none: 36 }
/** The radius of the round piece whose depth and shadow a large piece takes. */
const LARGEST_RADIUS = 40

const PIECE = 20
const LIGHTS_AT = 24
const HEAD = LIGHTS_AT + 4 + LIGHTS * 4 + 4
const REACHES_AT = HEAD + PIECE * (MOST_PIECES + 1)
const SIDE = MOST_PIECES + 1
const CELLS_AT = REACHES_AT + Math.ceil((SIDE * SIDE) / 4) * 4
const FLOATS = CELLS_AT + MOST_CELLS

const wgsl = /* wgsl */ `${glassOptics}
struct Piece {
  // Half width, half height, corner radius, optical radius.
  shape:vec4f,
  // Center, lift and how clear it is.
  place:vec4f,
  // The stretch [xx, xy, yy], and how much a pointer over it lights it.
  stretch:vec4f,
  // Where it is heading, the finger's light and how far that has spread.
  flow:vec4f,
  // The finger, and how much of a drop the piece is.
  touch:vec4f,
}
struct Field {
  // Half the plan's size, and the cells across and down.
  plan:vec4f,
  optics:vec4f,
  finish:vec4f,
  light:vec4f,
  veil:vec4f,
  // How far a drop sees, its veil and its spread of colors.
  drop:vec4f,
  around:vec4f,
  // Each light: where its finger is, how bright it is and how far it has spread.
  lights:array<vec4f,${LIGHTS}>,
  // The piece that each finger holds.
  holders:vec4f,
  pieces:array<Piece,${MOST_PIECES + 1}>,
  reaches:array<vec4f,${Math.ceil((SIDE * SIDE) / 4)}>,
  cells:array<vec4u,${MOST_CELLS / 4}>,
}
@group(1) @binding(0) var<uniform> field: Field;

const NONE=${NONE}u;
struct Outline {
  // Distance to the edge, below zero inside, and the way out of the glass.
  d:f32, out:vec2f,
  // Each of the four pieces' share of this point. They add up to 1.
  share:vec4f,
  // 0 where two edges meet head on and cancel, which is no edge at all.
  firm:f32,
}
fn nearest(q:vec2f)->vec4u {
  let size=vec2u(field.plan.zw);
  let at=min(vec2u(max(q/(2.*field.plan.xy)*field.plan.zw,vec2f(0.))),size-1u);
  let cell=at.y*size.x+at.x;
  let four=field.cells[cell/4u][cell%4u];
  return (vec4u(four)>>vec4u(0u,8u,16u,24u))&vec4u(255u);
}
fn box(q:vec2f,i:u32)->vec3f {
  return piece(q-field.pieces[i].place.xy,field.pieces[i].shape,field.pieces[i].stretch.xyz);
}
fn reachOf(a:u32,b:u32)->f32 {
  let i=a*${SIDE}u+b;
  return field.reaches[i/4u][i%4u];
}
// How near two distances are over the pair's reach. Where a third piece is nearer, it ends their blend over a short way,
// or their neck would run on into the gap beside the third one and break off there.
fn blend(a:f32,b:f32,least:f32,reach:f32)->f32 {
  return max(1.-abs(a-b)/max(.0001,reach),0.)*max(1.-(min(a,b)-least)/max(.0001,min(reach,6.)),0.);
}
fn outline(q:vec2f,who:vec4u)->Outline {
  let a=box(q,who.x);
  let b=box(q,who.y);
  let c=box(q,who.z);
  let e=box(q,who.w);
  let all=vec4f(a.x,b.x,c.x,e.x);
  let least=min(min(a.x,b.x),min(c.x,e.x));
  let first=vec4f(all==vec4f(least));
  let reach=array<f32,6>(reachOf(who.x,who.y),reachOf(who.x,who.z),reachOf(who.x,who.w),reachOf(who.y,who.z),reachOf(who.y,who.w),reachOf(who.z,who.w));
  let n=array<f32,6>(
    blend(a.x,b.x,least,reach[0]),blend(a.x,c.x,least,reach[1]),blend(a.x,e.x,least,reach[2]),
    blend(b.x,c.x,least,reach[3]),blend(b.x,e.x,least,reach[4]),blend(c.x,e.x,least,reach[5]));
  // Only the strongest pair pulls. Their sum would leave a scrap of glass in the gap where four corners meet.
  let pull=.25*max(max(max(n[0]*n[0]*reach[0],n[1]*n[1]*reach[1]),max(n[2]*n[2]*reach[2],n[3]*n[3]*reach[3])),max(n[4]*n[4]*reach[4],n[5]*n[5]*reach[5]));
  let to=vec4f(all.xxxy<all.yzwz);
  let last=vec2f(all.yz<all.ww);
  let s=.5*vec4f(n[0],n[1],n[2],n[3])*(2.*to-1.);
  let t=.5*vec2f(n[4],n[5])*(2.*last-1.);
  // Each blend moves half its strength from the nearer piece to the farther one.
  let raw=first/dot(first,vec4f(1.))+vec4f(-s.x-s.y-s.z,s.x-s.w-t.x,s.y+s.w-t.y,s.z+t.x+t.y);
  let held=max(raw,vec4f(0.));
  let share=held/max(.0001,dot(held,vec4f(1.)));
  let out=a.yz*share.x+b.yz*share.y+c.yz*share.z+e.yz*share.w;
  let whole=dot(share,vec4f(length(a.yz),length(b.yz),length(c.yz),length(e.yz)));
  // The flat middle of a piece has no slope. Its distance stands as it is.
  let scale=(whole+.0001)/(max(length(out),.5*whole)+.0001);
  let firm=smoothstep(.15,.6,length(out)/max(whole,.0001));
  return Outline((least-pull)*scale,out,share,firm);
}

// What one finger's light adds to the glass around the piece it holds. An edge that faces the finger catches it, and so does
// the far edge, where it leaves the glass again.
fn lightFrom(i:u32,q:vec2f,who:vec4u,share:vec4f,boundary:vec2f,inset:f32)->f32 {
  let held=dot(share,vec4f(who==vec4u(u32(field.holders[i]))));
  let to=field.lights[i].xy-q;
  let away=length(to);
  let reach=field.around.x*(.4+.6*field.lights[i].w);
  let fall=1.+away*away/(reach*reach);
  let facing=dot(boundary,to)/max(away,.0001);
  let edge=exp(-inset*.2)*(field.around.y*pow(max(0.,facing),2.)+field.around.z*pow(max(0.,-facing),4.));
  return (1.-held)*field.lights[i].z*(edge+field.around.w)/(fall*fall);
}

@fragment fn fsMain(input:Vertex)->@location(0) vec4f {
  let dims=vec2f(textureDimensions(bg));
  let px=frame.viewport/dims;
  let aa=px.x;
  let screenUv=input.position.xy/dims;
  let q=input.point+field.plan.xy;
  let who=nearest(q);
  if(who.x==NONE){return vec4f(0.);}
  let shape=outline(q,who);
  let share=shape.share;
  let boundary=shape.out;
  let a=field.pieces[who.x];
  let b=field.pieces[who.y];
  let c=field.pieces[who.z];
  let e=field.pieces[who.w];
  let radius=dot(share,vec4f(a.shape.w,b.shape.w,c.shape.w,e.shape.w));
  let place=mat4x4f(a.place,b.place,c.place,e.place)*share;
  let flow=mat4x4f(a.flow,b.flow,c.flow,e.flow)*share;
  let over=dot(share,vec4f(a.stretch.w,b.stretch.w,c.stretch.w,e.stretch.w));
  let lift=place.z;
  let press=place.w;
  // Of two lit pieces, a point takes the finger that lights it more.
  let lit=share*(vec4f(a.flow.z,b.flow.z,c.flow.z,e.flow.z)+.0001);
  let finger=(mat4x4f(a.touch,b.touch,c.touch,e.touch)*lit).xy/dot(lit,vec4f(1.));
  let spot=q-finger;
  let glow=flow.z;
  let spotTo=radius*(.3+.7*min(flow.w,1.));
  let contact=exp(-dot(spot,spot)/(spotTo*spotTo*1.28));
  let shineTo=radius*(.55+1.14*flow.w);
  let shine=exp(-dot(spot,spot)/(2.*shineTo*shineTo));
  let drop=dot(share,vec4f(a.touch.z,b.touch.z,c.touch.z,e.touch.z));
  let d=shape.d-radius*contact*glow*.037;
  let inset=max(-d,0.);
  let cov=1.-smoothstep(-.56*aa,.56*aa,d);
  let light=field.light.xy;
  let facing=dot(light,boundary);
  let sheen=field.finish.y;
  // Inside, nothing of the shade shows, so its second look at the pieces waits for the edge.
  var outside=vec4f(0.);
  if(cov<1.){
    let large=max(0.,radius-32.);
    let under=q+light*(8.+lift*7.);
    let shadowDistance=outline(under,nearest(under)).d;
    let spread=4.+min(large,44.)*.417+lift*6.;
    let shadow=(.012+.003*min(large,44.))*smoothstep(-2.*spread,2.*spread,-shadowDistance);
    let ring=.006*bell((shadowDistance+2.)/6.);
    let fade=1.-smoothstep(.44,.89,d/(radius*(1.+.46*lift)));
    let side=1.-pow(abs(facing),3.);
    let outlineShade=(1.-smoothstep(.17,.8,d))*side*shape.firm;
    let brightness=dot(encode(sampleLight(screenUv,0.)),vec3f(.2126,.7152,.0722));
    outside=vec4f(vec3f(0.),clamp(field.finish.w*(shadow+ring)*fade+sheen*(.94-.67*brightness)*outlineShade,0.,1.));
    // A drop gathers the light that falls through it into a spot on its far side.
    let gathered=(q-place.xy+light*radius*1.02)/(radius*vec2f(.62,.34));
    if(drop>0.){outside+=vec4f(encode(sampleLight(screenUv,2.))*.9*drop*exp(-dot(gathered,gathered)),0.);}
    if(cov<=0.){return outside;}
  }

  let shoulder=max(1.,mix(min(radius*field.optics.x,field.optics.y)*(1.+.10*lift),radius,drop));
  let thickness=min(radius*field.optics.z,field.optics.w)*(1.+.11*lift-.07*press);
  let lean=clamp((finger-place.xy)/(2.*radius),vec2f(-1.),vec2f(1.))*max(over,min(1.,glow));
  let tilt=flow.xy*vec2f(.029,.035)-lean*.005+spot*contact*glow*.036/radius;
  let t=clamp(1.-inset/shoulder,0.,1.);
  let slope=boundary*t;
  let steep=min(1.,dot(slope,slope));
  let turned=-slope*radius*(1.+field.drop.x+field.drop.y*steep*steep);
  let refracted=mix(thickness*(tilt-boundary*sagAt(t)),turned,drop);
  let sampleAt=screenUv+refracted/frame.viewport;
  // How many pixels of the page one pixel of the glass spans, across the rim and along a corner. It follows from
  // the shape, because a derivative would rule out the returns above.
  let across=1.+thickness*t/(shoulder*sqrt(max(.0025,1.-t*t)));
  let along=1.+thickness*sagAt(t)/max(4.,radius-inset);
  let width=mix(max(across,along),field.drop.x+5.*field.drop.y*steep*steep,drop);

  let pixel=1./dims;
  let frost=field.finish.x/aa;
  var source=scatter(sampleAt,frost,pixel,width);
  let shift=refracted*mix(field.light.w,field.drop.w,drop)/frame.viewport;
  let level=clamp(log2(max(1.,max(frost,width*.48))),0.,5.);
  let plus=sampleLight(sampleAt+shift,level);
  let minus=sampleLight(sampleAt-shift,level);
  let middle=sampleLight(sampleAt,level);
  source+=encode(vec3f(plus.r,middle.g,minus.b))-encode(middle);
  let luma=dot(source,vec3f(.2126,.7152,.0722));
  let plain=mix(.125,.015,drop)+.955*luma+(source-luma)*1.06;
  // A press clears the veil, and less so where the ground needs more of it to keep a name readable.
  let veil=mix(field.veil.a,field.drop.z,drop)*(1.-.25*(1.-field.veil.a)*press);
  // A ball is dark toward the light and passes it on through the far side.
  let toward=dot(slope,light);
  let up=sqrt(1.-steep);
  let passed=mix(1.,.7+.35*up-.3*toward+1.1*pow(max(0.,-toward),2.),drop);
  let transmitted=mix(plain,field.veil.rgb,veil)*passed;
  let facingLight=dot(boundary,normalize(light+tilt));
  let angle=field.light.z;
  let base=clamp(dot(transmitted,vec3f(.2126,.7152,.0722)),0.,1.);
  let key=lobe(facingLight,inset,angle,base,0.);
  let fill=lobe(-facingLight,inset,angle,base,0.);
  let caustic=field.finish.z*pow(max(0.,-facing),4.)*bell((inset-1.4)/1.8)*(.04+.24*lift);
  // The finger's light fills the glass from the touch and gathers where the rim catches it.
  let contactLight=contact*.026*max(over,min(1.,glow))+shine*glow*(.1+.42*exp(-inset*.32))
    +lightFrom(0u,q,who,share,boundary,inset)+lightFrom(1u,q,who,share,boundary,inset);
  // The sky in a ball: one small clear glint, its soft edge, and the thin bright line of a steep side.
  let sky=dot(vec3f(slope,up),normalize(vec3f(light*.72+vec2f(-.34,0.),1.)));
  let ball=drop*(.85*smoothstep(.978,.994,sky)+.16*smoothstep(.86,1.,sky)+.34*pow(1.-up,3.)*(.3+.7*max(0.,toward)));
  let rim=1.+.13*smoothstep(.30,.62,base)-.49*smoothstep(.63,.93,base);
  return mix(outside,vec4f(transmitted+sheen*(rim*(key+fill)+contactLight)+caustic+ball,1.),cov);
}
`

export interface FieldUniforms {
  readonly floats: Float32Array
}

export const fieldMaterial: MaterialManifest<FieldUniforms> = {
  ...unlitSurfaceManifest,
  name: 'liquid-calendar-field',
  needsBackdrop: true,
  depthTest: false,
  readsKeyLight: false,
  readsKeyLightPosition: false,
  wgsl,
  customUniforms: {
    initial: { floats: new Float32Array(FLOATS) },
    byteSize: FLOATS * 4,
    pack({ floats }, view, offset) {
      // As bytes: some of the numbers are packed cells, which a copy as floats may change.
      new Uint8Array(view.buffer, view.byteOffset + offset, FLOATS * 4).set(new Uint8Array(floats.buffer))
    },
  },
}

const LIGHT = { angle: (270 * Math.PI) / 180, spread: (80 * Math.PI) / 180 }

/** Writes the pieces of each frame into one buffer and draws them. */
export class GlassField {
  private readonly floats = new Float32Array(FLOATS)
  private readonly cells = new Uint32Array(this.floats.buffer, CELLS_AT * 4, MOST_CELLS)
  private readonly found = new Float32Array(MOST_CELLS * 4)
  private readonly columns: number
  private readonly rows: number
  private readonly values: FieldUniforms = { floats: this.floats }

  constructor(private readonly w: number, private readonly h: number) {
    const cell = Math.max(SMALLEST_CELL, Math.sqrt((w * h) / (MOST_CELLS * 0.94)))
    this.columns = Math.ceil(w / cell)
    this.rows = Math.ceil(h / cell)
    this.floats.set([
      w / 2, h / 2, this.columns, this.rows,
      ...LOOK.shoulder, ...LOOK.depth,
      LOOK.frost, LOOK.sheen, LOOK.caustic, LOOK.shadow,
      Math.cos(LIGHT.angle), Math.sin(LIGHT.angle), LIGHT.spread, LOOK.dispersion,
      ...LOOK.veil,
      ...LOOK.drop,
      ...LOOK.light,
    ])
    this.write(NONE, { half: { x: 1, y: 1 }, corner: 1, pose: away, over: 0 })
  }

  /** `reach` is the width in px over which two pieces blend. It bridges a gap of half its width. */
  draw(ctx: SurfaceFrameContext<FieldUniforms>, pieces: readonly FieldPiece[], reach: (a: number, b: number) => number) {
    const count = Math.min(pieces.length, MOST_PIECES)
    for (let i = 0; i < count; i++) {
      const piece = pieces[i]
      if (piece) this.write(i, piece)
      for (let j = 0; j < i; j++) {
        this.floats[REACHES_AT + i * SIDE + j] = this.floats[REACHES_AT + j * SIDE + i] = reach(j, i)
      }
    }
    this.light(pieces.slice(0, count))
    this.sort(pieces, count)
    ctx.setPose({ x: this.w / 2 - ctx.viewport.width / 2, y: ctx.viewport.height / 2 - this.h / 2, z: 0, sx: this.w, sy: this.h })
    ctx.setUniforms(this.values)
  }

  /** The brightest fingers light the glass around them, so a light that fades after a release stays beside a new one. */
  private light(pieces: readonly FieldPiece[]) {
    const brightest = pieces.map(({ pose }, index) => ({ pose, index })).sort((a, b) => b.pose.glow.level - a.pose.glow.level)
    for (let i = 0; i < LIGHTS; i++) {
      const at = LIGHTS_AT + 4 + i * 4
      const { pose, index } = brightest[i] ?? { pose: away, index: NONE }
      this.floats.set([pose.x + pose.glow.x, pose.y + pose.glow.y, Math.max(0, pose.glow.level), pose.glow.reach], at)
      this.floats[LIGHTS_AT + 4 + LIGHTS * 4 + i] = index
    }
  }

  private write(index: number, { half, corner, pose, over }: FieldPiece) {
    const { size, stretch, flow, glow } = pose
    const radius = Math.min(LARGEST_RADIUS, half.x * size, half.y * size)
    const part = Math.min(1, Math.max(0, (DROP.none - Math.max(half.x, half.y) * size) / (DROP.none - DROP.all)))
    const drop = part * part * (3 - 2 * part)
    this.floats.set([
      half.x * size, half.y * size, Math.min(corner * size, half.x * size, half.y * size), radius,
      pose.x, pose.y, pose.lift, pose.clear,
      ...stretch, over,
      flow.x, flow.y, glow.level, glow.reach,
      pose.x + glow.x, pose.y + glow.y, drop, 0,
    ], HEAD + index * PIECE)
  }

  /** Writes the four nearest pieces into each cell that a piece or its shadow reaches. */
  private sort(pieces: readonly FieldPiece[], count: number) {
    const { columns, rows, cells, found } = this
    const width = this.w / columns
    const height = this.h / rows
    cells.fill(NONE * 0x01010101)
    found.fill(Infinity)
    const room = LARGEST_RADIUS * 1.35 + 16 + Math.hypot(width, height) / 2
    for (let i = 0; i < count; i++) {
      const piece = pieces[i]
      if (!piece) continue
      const { x, y, size } = piece.pose
      // A stretch reaches at most this much past the box at rest.
      const halfX = piece.half.x * size * 1.08
      const halfY = piece.half.y * size * 1.08
      const last = { column: Math.min(columns - 1, Math.floor((x + halfX + room) / width)), row: Math.min(rows - 1, Math.floor((y + halfY + room) / height)) }
      for (let row = Math.max(0, Math.floor((y - halfY - room) / height)); row <= last.row; row++) {
        const dy = Math.max(0, Math.abs((row + 0.5) * height - y) - halfY)
        for (let column = Math.max(0, Math.floor((x - halfX - room) / width)); column <= last.column; column++) {
          const dx = Math.max(0, Math.abs((column + 0.5) * width - x) - halfX)
          this.insert(row * columns + column, i, Math.hypot(dx, dy))
        }
      }
    }
  }

  private insert(cell: number, index: number, distance: number) {
    const { cells, found } = this
    let at = 3
    if (distance >= (found[cell * 4 + 3] ?? 0)) return
    while (at > 0 && distance < (found[cell * 4 + at - 1] ?? 0)) {
      found[cell * 4 + at] = found[cell * 4 + at - 1] ?? Infinity
      at--
    }
    found[cell * 4 + at] = distance
    const known = cells[cell] ?? 0
    const before = known & (2 ** (at * 8) - 1)
    const after = at === 3 ? 0 : (known >>> (at * 8)) << ((at + 1) * 8)
    cells[cell] = (before | (index << (at * 8)) | after) >>> 0
  }
}

const away: GlassPose = {
  x: -9999, y: -9999, stretch: [1, 0, 1], size: 1, lift: 0, clear: 0, flow: { x: 0, y: 0 },
  glow: { x: 0, y: 0, level: 0, reach: 0 },
}
