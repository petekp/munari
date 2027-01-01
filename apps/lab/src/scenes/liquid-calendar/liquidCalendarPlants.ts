// Plants — paper cut-outs as SVG paths, one kind for each room.
//
// The law: a plant fills its room from the first hour to the last and reaches over
// both of its sides. Glass shows its edge only by what it bends, so there is no
// place for a meeting where nothing lies under the edge.
//
// Every leaf is folded: one half takes the light and the other lies in shade. The
// paths of one tone are joined, so a plant is a handful of elements at any size.
import type { GlassPoint } from '../../behaviors/glassBody'

export interface PlantPaths {
  readonly stem: string
  readonly shade: string
  readonly light: string
  /** Only the poppy has flowers. */
  readonly flower: string
}
/** The strip a plant fills, in px. */
export interface Bed {
  /** The middle of the room. */
  readonly x: number
  readonly top: number
  readonly bottom: number
  readonly column: number
  readonly hour: number
}
type Side = 1 | -1
const SIDES: readonly Side[] = [-1, 1]

const round = (n: number) => Math.round(n * 10) / 10
/** The same uneven number for the same leaf each time, from -1 to 1. */
const uneven = (i: number) => Math.sin(i * 12.9898 + 4.1)

/** A leaf's own axes: along it, and across it. */
type Place = (along: number, across: number) => string
function placeAt({ x, y }: GlassPoint, degrees: number, side: Side = 1): Place {
  const turn = (degrees * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  return (along, across) => round(x + side * (along * cos + across * sin)) + ' ' + round(y - along * sin + across * cos)
}
const from = (x: number, y: number): GlassPoint => ({ x, y })

class Cutter {
  private readonly paths = { stem: '', shade: '', light: '', flower: '' }
  get cut(): PlantPaths {
    return this.paths
  }
  add(layer: keyof PlantPaths, path: string) {
    this.paths[layer] += path
  }

  /** A folded leaf. `teeth` notch its rim. */
  leaf(at: Place, length: number, width: number, teeth = 0) {
    for (const side of SIDES) {
      const rim = (u: number, share = 1) => at(u * length, side * width * share * Math.sin(Math.PI * u ** 0.8))
      let path = 'M' + at(0, 0)
      if (teeth === 0) path += 'Q' + at(length * 0.42, side * width * 1.9) + ' ' + at(length, 0)
      for (let i = 1; i <= teeth; i++) path += 'Q' + rim((i - 0.35) / teeth, 1.14) + ' ' + rim(i / teeth) + 'L' + rim(Math.min(1, (i + 0.08) / teeth), 0.84)
      this.add(side < 0 ? 'light' : 'shade', path + 'L' + at(length, 0) + 'Z')
    }
  }

  /** A leaf with fingers, each `[degrees, length]`, from the tip outward on both sides. */
  lobed(at: Place, size: number, fingers: readonly (readonly [number, number])[], notch: number) {
    for (const side of SIDES) {
      const on = (degrees: number, far: number) => {
        const turn = (degrees * Math.PI) / 180
        return at(Math.cos(turn) * far * size, side * Math.sin(turn) * far * size)
      }
      let path = 'M' + at(0, 0)
      for (const [i, [degrees, length]] of fingers.entries()) {
        const next = fingers[i + 1]?.[0] ?? degrees + 50
        const last = fingers[i - 1]?.[0] ?? degrees
        path += (i === 0 ? 'L' + on(degrees, length) : 'Q' + on((degrees * 2 + last) / 3, length * 0.9) + ' ' + on(degrees, length))
        path += 'Q' + on((degrees * 2 + next) / 3, length * 0.9) + ' ' + on((degrees + next) / 2, notch)
      }
      this.add(side < 0 ? 'light' : 'shade', path + 'Z')
    }
  }

  /** A fan with a scalloped rim. */
  fan(layer: 'light' | 'shade' | 'flower', at: Place, size: number, [start, end]: readonly [number, number], scallops: number) {
    const on = (i: number, far: number) => {
      const turn = ((start + ((end - start) * i) / scallops) * Math.PI) / 180
      return at(Math.cos(turn) * far * size, Math.sin(turn) * far * size)
    }
    let path = 'M' + at(0, 0) + 'L' + on(0, 0.86)
    for (let i = 0; i < scallops; i++) {
      path += 'Q' + on(i + 0.12, 1.06) + ' ' + on(i + 0.5, 1.04) + 'Q' + on(i + 0.88, 1.06) + ' ' + on(i + 1, 0.86)
    }
    this.add(layer, path + 'Z')
  }
}

/** Runs down a bed in steps of a part of an hour. The first leaf rises by `crown`, a share of the column, and stays below the room's name. */
function* along({ top, bottom, hour, column }: Bed, each: number, start = 0.3, crown = 0): Generator<readonly [y: number, i: number]> {
  const first = Math.max(start, (crown * column) / hour)
  for (let i = 0; top + (first + i * each) * hour < bottom + hour * 0.6; i++) yield [top + (first + i * each) * hour, i]
}
const straight = (cutter: Cutter, { x, top, bottom }: Bed) => cutter.add('stem', `M${round(x)} ${round(top)}V${round(bottom)}`)

type Grow = (cutter: Cutter, bed: Bed) => void

const fern: Grow = (cutter, bed) => {
  const { x, column } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.4, 0.42)) {
    for (const side of SIDES) {
      const rise = 24 + 5 * uneven(i + side)
      const long = column * 0.56
      const at = placeAt(from(x, y), rise, side)
      cutter.add('stem', 'M' + at(0, 0) + 'L' + at(long * 0.9, 0))
      for (let n = 1; n <= 6; n++) {
        const size = column * 0.17 * (1 - n * 0.1)
        const foot = at(long * (n / 7), 0).split(' ').map(Number)
        const [fx = x, fy = y] = foot
        for (const turn of [58, -58]) cutter.leaf(placeAt(from(fx, fy), rise + turn, side), size, size * 0.17)
      }
      const [tx = x, ty = y] = at(long * 0.86, 0).split(' ').map(Number)
      cutter.leaf(placeAt(from(tx, ty), rise, side), column * 0.12, column * 0.022)
    }
  }
}

const moss: Grow = (cutter, bed) => {
  const { x, column } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.36, 0.4, 0.5)) {
    const side: Side = i % 2 === 0 ? 1 : -1
    const size = column * (0.5 + 0.05 * uneven(i))
    cutter.fan(i % 4 < 2 ? 'light' : 'shade', placeAt(from(x, y), 14, side), size, [-62, 44], 6)
  }
}

const pine: Grow = (cutter, bed) => {
  const { x, column, hour } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.13, 0.34, 0.42)) {
    for (const side of SIDES) {
      const long = column * (0.54 + 0.06 * uneven(i * 2 + side))
      const at = placeAt(from(x, y), 40 + 6 * uneven(i + side * 3), side)
      const wide = column * 0.017
      cutter.add((i + (side > 0 ? 1 : 0)) % 2 === 0 ? 'light' : 'shade', 'M' + at(0, -wide) + 'L' + at(long * 0.8, -wide) + 'L' + at(long, 0) + 'L' + at(long * 0.8, wide) + 'L' + at(0, wide) + 'Z')
    }
  }
  cutter.add('stem', `M${round(x)} ${round(bed.top + hour * 0.1)}v1`)
}

const reed: Grow = (cutter, bed) => {
  const { x, column, hour } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.3, 0.75)) {
    for (const side of SIDES) {
      const tip = from(x + side * column * (0.5 + 0.09 * uneven(i + side)), y - hour * (0.62 + 0.2 * uneven(i * 3 + side)))
      const bend = from(x + side * column * 0.1, y - hour * 0.5)
      const wide = column * 0.1
      const path = (inner: number) => `M${round(x)} ${round(y)}Q${round(bend.x + side * inner)} ${round(bend.y + inner)} ${round(tip.x)} ${round(tip.y)}`
      cutter.add('shade', path(0) + `Q${round(bend.x + side * wide)} ${round(bend.y + wide)} ${round(x)} ${round(y)}Z`)
      cutter.add('light', path(wide) + `Q${round(bend.x + side * wide * 2)} ${round(bend.y + wide * 2)} ${round(x)} ${round(y + wide * 0.5)}Z`)
    }
  }
  for (const [y, i] of along(bed, 0.9, 0.7)) {
    const head = from(x + (i % 2 === 0 ? -1 : 1) * column * 0.27, y)
    cutter.add('stem', `M${round(head.x)} ${round(y - column * 0.24)}V${round(y + hour * 0.7)}`)
  }
}

const sage: Grow = (cutter, bed) => {
  const { x, column } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.42, 0.5, 0.36)) {
    for (const side of SIDES) cutter.leaf(placeAt(from(x, y), 30 + 6 * uneven(i + side), side), column * (0.56 + 0.03 * uneven(i)), column * 0.12)
  }
}

const poppy: Grow = (cutter, bed) => {
  const { x, column, hour } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.34, 0.6)) {
    for (const side of SIDES) cutter.leaf(placeAt(from(x, y), 16 + 10 * uneven(i + side), side), column * 0.54, column * 0.06, 6)
  }
  for (const [y, i] of along(bed, 0.8, 0.45)) {
    const side: Side = i % 2 === 0 ? -1 : 1
    const head = from(x + side * column * 0.24, y)
    const size = column * (0.24 + 0.03 * uneven(i))
    cutter.add('stem', `M${round(head.x)} ${round(y)}Q${round(head.x)} ${round(y + hour * 0.3)} ${round(x)} ${round(y + hour * 0.45)}`)
    cutter.fan('flower', placeAt(head, 0), size, [0, 360], 5)
  }
}

const ivy: Grow = (cutter, bed) => {
  const { x, top, bottom, column, hour } = bed
  let vine = `M${round(x)} ${round(top)}`
  const sway = column * 0.14
  for (let y = top, side = 1; y < bottom; y += hour * 0.44, side = -side) vine += `q${round(side * sway)} ${round(hour * 0.22)} 0 ${round(hour * 0.44)}`
  cutter.add('stem', vine)
  for (const [y, i] of along(bed, 0.44, 0.22, 0.34)) {
    const side: Side = i % 2 === 0 ? 1 : -1
    const size = column * (0.4 + 0.04 * uneven(i))
    cutter.lobed(placeAt(from(x + side * column * 0.12, y), -14 + 14 * uneven(i), side), size, [[0, 1], [48, 0.82], [104, 0.62]], 0.46)
    cutter.lobed(placeAt(from(x - side * column * 0.16, y + hour * 0.1), 24 + 14 * uneven(i + 5), side === 1 ? -1 : 1), size * 0.72, [[0, 1], [48, 0.82], [104, 0.62]], 0.46)
  }
}

const mint: Grow = (cutter, bed) => {
  const { x, column } = bed
  straight(cutter, bed)
  for (const [y, i] of along(bed, 0.46, 0.5, 0.34)) {
    for (const side of SIDES) cutter.leaf(placeAt(from(x, y), 22 + 6 * uneven(i + side), side), column * 0.56, column * 0.15, 8)
  }
}

const kinds = [fern, moss, pine, reed, sage, poppy, ivy, mint]

/** The plant of a room, by the room's place in the list. */
export function plantOf(room: number, bed: Bed): PlantPaths {
  const cutter = new Cutter()
  kinds[room % kinds.length]?.(cutter, bed)
  return cutter.cut
}
