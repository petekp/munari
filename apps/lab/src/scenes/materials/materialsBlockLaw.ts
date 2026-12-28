// Block shapes — samples with a flat or slightly swelled top and folded or leaning
// sides: a slab, an ice tray, a body panel, a keycap.
//
// Ownership: materialsMeshLaw.ts has the rules every shape keeps.

import { depthInside, edged, even, onRoundCorners, parts, QUARTER_TURN, roundedSide, smoothStep, withSide, type SampleShape } from './materialsMeshLaw'

export interface SlabCrown {
  readonly height: number
  readonly bend: 'x' | 'y'
}

const NO_CROWN: SlabCrown = { height: 0, bend: 'x' }

/**
 * A slab `thickness` px deep whose sides fold down to the page, with its top edge rounded by `round`.
 * The box's CSS radius must be at least `slabRadius(thickness, round)`, and the slab's own corners come out that much sharper.
 * A `crown` swells the top: `x` bends it along its width and `y` along its height.
 */
export function slab(thickness: number, round: number, cornerRadius: number, crown: SlabCrown = NO_CROWN): SampleShape {
  const wall = thickness - round
  const fold = wall + round * QUARTER_TURN
  const band = slabRadius(thickness, round)
  if (cornerRadius < band) throw new Error('A slab needs a corner radius of at least its folded side')
  return {
    segments: [edged(crown.height > 0 && crown.bend === 'x' ? 96 : 24, 20, 1), edged(crown.height > 0 && crown.bend === 'y' ? 96 : 24, 20, 1)],
    place: (atX, atY, width, height) => {
      // The side is in px, so its cells are too. Cells sized with the window left the rounded edge as one flat strip.
      const x = withSide(atX, width, band)
      const y = withSide(atY, height, band)
      const halfWidth = width / 2
      const halfHeight = height / 2
      const px = x - halfWidth
      const py = y - halfHeight
      const beyondX = Math.abs(px) - (halfWidth - cornerRadius)
      const beyondY = Math.abs(py) - (halfHeight - cornerRadius)
      const inCorner = beyondX > 0 && beyondY > 0
      const reach = Math.hypot(beyondX, beyondY)
      const depth = inCorner ? cornerRadius - reach : Math.min(halfWidth - Math.abs(px), halfHeight - Math.abs(py))
      const scaleX = (halfWidth - round) / (halfWidth - band)
      const scaleY = (halfHeight - round) / (halfHeight - band)
      // The sides rise to the crown, so the swell runs out to every edge.
      const u = crown.bend === 'y' ? 0 : Math.min(1, Math.abs(px) / (halfWidth - band))
      const v = crown.bend === 'x' ? 0 : Math.min(1, Math.abs(py) / (halfHeight - band))
      const swell = 1 + (crown.height / thickness) * (1 - u * u) * (1 - v * v)
      if (depth >= band) return { x: halfWidth + px * scaleX, y: halfHeight + py * scaleY, z: thickness * swell }
      const sideways = beyondX > beyondY
      const outX = Math.sign(px) * (inCorner ? beyondX / reach : Number(sideways))
      const outY = Math.sign(py) * (inCorner ? beyondY / reach : Number(!sideways))
      const along = (Math.max(depth, 0) / band) * fold
      const turn = Math.max(0, (along - wall) / round)
      const inset = round * Math.cos(turn)
      return {
        x: halfWidth + (px - outX * (band - depth)) * scaleX + outX * inset,
        y: halfHeight + (py - outY * (band - depth)) * scaleY + outY * inset,
        z: (turn > 0 ? wall + round * Math.sin(turn) : along) * swell,
      }
    },
  }
}

/** The part of the content, in px from its edge, that a slab folds into its side. */
export function slabRadius(thickness: number, round: number): number {
  return thickness - round + round * QUARTER_TURN
}

/** An ice tray: a soft-edged block with `count` by `count` rounded wells. `depth` and `corner` are shares of the size. */
export function iceTray(count: number, depth: number, corner: number): SampleShape {
  const EDGE = 0.05
  return {
    segments: [even(156), even(156)],
    place: (atX, atY, width, length) => {
      const size = Math.min(width, length)
      const [x, y] = onRoundCorners(atX, atY, width, length, corner * size)
      const u = x / width
      const v = y / length
      const side = roundedSide(depthInside(x, y, width, length, corner * size), EDGE * size)
      const cell = (share: number) => {
        const at = ((share - EDGE) / (1 - 2 * EDGE)) * count
        return Math.abs(at - Math.min(count - 1, Math.max(0, Math.floor(at))) - 0.5)
      }
      const overX = cell(u) - 0.18
      const overY = cell(v) - 0.18
      const toWall = Math.hypot(Math.max(0, overX), Math.max(0, overY)) + Math.min(0, Math.max(overX, overY)) - 0.23
      const well = smoothStep(0, -0.2, toWall)
      return { x, y, z: size * depth * side * (1.25 - well) }
    },
  }
}

/** A pressed body panel: one crease sweeps across it, with a full curve above and a hollow below. */
export function bodyPanel(height: number, corner: number): SampleShape {
  const EDGE = 0.04
  return {
    segments: [edged(80), edged(100)],
    place: (atX, atY, width, length) => {
      const size = Math.min(width, length)
      const [x, y] = onRoundCorners(atX, atY, width, length, corner * size)
      const creaseAt = 0.56 - 0.12 * (x / width)
      // The mesh's middle row runs along the crease, or the crease breaks into dashes.
      const v = y / length
      const down = v < 0.5 ? 2 * v * creaseAt : creaseAt + (2 * v - 1) * (1 - creaseAt)
      const below = down - creaseAt
      const side = roundedSide(depthInside(x, down * length, width, length, corner * size), EDGE * size)
      const past = smoothStep(-0.045, 0.045, below)
      const swell = (1 - past) * (1 - (below / 0.62) ** 2) + past * (0.45 + 0.55 * Math.exp(-7 * below))
      return { x, y: down * length, z: size * height * side * (0.35 + 0.65 * swell) }
    },
  }
}

export interface FrustumCut {
  /** Shares of the shorter side. */
  readonly height: number
  readonly inset: number
  readonly corner: number
  readonly soft: number
  /** How far the top dips across its width, as a share of the height. */
  readonly dip: number
}

function smoothMin(a: number, b: number, blend: number): number {
  const mix = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / blend))
  return b + (a - b) * mix - blend * mix * (1 - mix)
}

/** A block whose sides lean in to a smaller top, as a keycap's or a cast bar's do. */
export function frustum({ height, inset, corner, soft, dip }: FrustumCut): SampleShape {
  return {
    // Small cells cover the leaning sides. The top is one gentle curve.
    segments: [parts([0.2, 28], [0.8, 24], [1, 28]), parts([0.2, 28], [0.8, 24], [1, 28])],
    place: (atX, atY, width, length) => {
      const size = Math.min(width, length)
      const [x, y] = onRoundCorners(atX, atY, width, length, corner * size)
      const depth = depthInside(x, y, width, length, corner * size)
      const across = Math.min(1, Math.abs(x - width / 2) / (width / 2 - inset * size))
      const top = height * size * (1 - dip * (1 - across * across))
      const side = (depth / inset) * height
      return { x, y, z: Math.max(0, smoothMin(top, side, soft * size)) }
    },
  }
}
