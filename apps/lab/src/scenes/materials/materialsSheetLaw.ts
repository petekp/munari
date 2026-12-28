// Sheet shapes — thin samples that are curled, rolled, hung, folded, crushed or
// torn.
//
// Ownership: materialsMeshLaw.ts has the rules every shape keeps.

import { even, smoothStep, type SampleShape } from './materialsMeshLaw'

/** A sheet rolled up from its right side, its left edge on the page. Its waves wander a little, as a held sheet's do. */
export function curl(height: number, waves: number): SampleShape {
  return {
    segments: [even(140), even(60)],
    place: (x, y, width, length) => {
      const across = x / width
      const wander = 0.09 * across * Math.sin(Math.PI * (1.3 * (y / length) + 0.2))
      return { x, y, z: height * width * across * (0.62 - 0.38 * Math.cos(2 * Math.PI * waves * (across + wander))) }
    },
  }
}

/** A roll with the end of its sheet pulled out toward the reader, almost flat. `share` of the length is the roll. */
export function unrolled(share: number): SampleShape {
  const WALL = 0.04
  const WAVE = 0.006
  // Pulled film bows across its width, so part of it always faces the window.
  const BOW = 0.1
  const sheet = share + WALL
  const roll = Array.from({ length: 90 }, (_, i) => (share * (i + 1)) / 90)
  const waves = Array.from({ length: 100 }, (_, i) => sheet + ((1 - sheet) * i) / 100)
  return {
    segments: [even(48), [...roll, ...waves]],
    place: (x, y, width, length) => {
      const v = y / length
      const radius = (share * length) / 2
      if (v > share) {
        const along = Math.max(0, (v - sheet) / (1 - sheet))
        const wave = length * WAVE * (0.5 - 0.5 * Math.cos(2 * Math.PI * (1.7 * along + 0.35 * along * (x / width))))
        const bow = width * BOW * smoothStep(0, 0.4, along) * (1 - (2 * x / width - 1) ** 2)
        return { x, y, z: v < sheet ? radius * (1 - (v - share) / WALL) : wave + bow }
      }
      const angle = (v / share - 0.5) * Math.PI
      return { x, y: radius * (1 + Math.sin(angle)), z: radius * (1 + Math.cos(angle)) }
    },
  }
}

// The same number from 0 to 1 for the same cell, evenly spread.
function hash(column: number, row: number, salt: number): number {
  const wide = Math.sin(column * 127.1 + row * 311.7 + salt * 74.7) * 43758.5453
  return wide - Math.floor(wide)
}

/** Where a point stands in a field, as one number. */
type Field = (x: number, y: number) => number

/** Smooth noise from -1 to 1, one bump about every whole step. */
function noise(salt: number): Field {
  // Neighboring points mostly share a cell. Working out its corners again for each point took 8 of the crumpled foil's
  // 47 ms (Node on an M2, 2026-12-27).
  let atColumn = Number.NaN
  let atRow = Number.NaN
  let topLeft = 0
  let topRight = 0
  let bottomLeft = 0
  let bottomRight = 0
  return (x, y) => {
    const column = Math.floor(x)
    const row = Math.floor(y)
    if (column !== atColumn || row !== atRow) {
      atColumn = column
      atRow = row
      topLeft = hash(column, row, salt)
      topRight = hash(column + 1, row, salt)
      bottomLeft = hash(column, row + 1, salt)
      bottomRight = hash(column + 1, row + 1, salt)
    }
    const u = (x - column) ** 2 * (3 - 2 * (x - column))
    const v = (y - row) ** 2 * (3 - 2 * (y - row))
    const top = topLeft * (1 - u) + topRight * u
    const bottom = bottomLeft * (1 - u) + bottomRight * u
    return 2 * (top * (1 - v) + bottom * v) - 1
  }
}

/** A hanging curtain: `pleats` round folds side by side, no two the same width, that sway more toward the hem. */
export function curtain(height: number, pleats: number): SampleShape {
  const WIDTHS = 0.016
  const WIDTH_TURNS = 2.3
  // Rounds each valley over about five cells. A sharp one drew dashes.
  const VALLEY = 0.45
  const widthPhase = (u: number) => 2 * Math.PI * (WIDTH_TURNS * u + 0.1)
  // Keeps both edges on the box, whatever the widths of the folds between them.
  const EVEN_ENDS = WIDTHS * Math.sin(widthPhase(0))
  const depths = noise(71)
  return {
    segments: [even(pleats * 32), even(40)],
    place: (x, y, width, length) => {
      const u = x / width
      const v = y / length
      // The mesh moves sideways with its folds, so each valley stays on one
      // column of cells. A valley that crosses columns breaks into dashes.
      const widths = WIDTHS * Math.sin(widthPhase(u)) - EVEN_ENDS
      const sway = 0.07 * v * u * (1 - u) * Math.sin(2 * Math.PI * (1.4 * u + 0.3 * v))
      const at = Math.min(pleats * u, pleats - 1e-6)
      const pleat = Math.floor(at + 1e-6)
      const arch = Math.sin(Math.PI * Math.max(0, at - pleat))
      const fold = (Math.hypot(arch, VALLEY) - VALLEY) / (Math.hypot(1, VALLEY) - VALLEY)
      // A narrow fold stands lower, so no side is steeper than about 60 degrees.
      // The pile breaks into speckles on a steeper one.
      const share = 1 + WIDTHS * 2 * Math.PI * WIDTH_TURNS * Math.cos(widthPhase((pleat + 0.5) / pleats))
      const deep = 0.75 + 0.25 * depths(pleat * 1.7 + 3, 1.6 * v)
      return { x: x + width * (widths - sway), y, z: height * width * share * fold * deep * (0.85 + 0.15 * v) }
    },
  }
}

/**
 * The squared distance to the nearest of a field of scattered sites, one in each unit cell.
 * Creases between two sites are slightly round, less so for a higher `sharp`.
 */
function toNearestSite(salt: number, sharp: number): Field {
  // Past this, a site adds less than a thousandth.
  const reach = 7 / sharp
  // Neighboring points mostly share a cell. Placing its nine sites again for each point took 60 ms for one ball.
  const sites = Array.from({ length: 9 }, () => ({ x: 0, y: 0, distance: 0 }))
  let atColumn = Number.NaN
  let atRow = Number.NaN
  return (x, y) => {
    const column = Math.floor(x)
    const row = Math.floor(y)
    if (column !== atColumn || row !== atRow) {
      atColumn = column
      atRow = row
      sites.forEach((site, i) => {
        const siteColumn = column + (i % 3) - 1
        const siteRow = row + Math.floor(i / 3) - 1
        site.x = siteColumn + hash(siteColumn, siteRow, salt)
        site.y = siteRow + hash(siteColumn, siteRow, salt + 1)
      })
    }
    let nearest = Number.POSITIVE_INFINITY
    for (const site of sites) {
      site.distance = (x - site.x) ** 2 + (y - site.y) ** 2
      nearest = Math.min(nearest, site.distance)
    }
    let sum = 0
    for (const { distance } of sites) if (distance - nearest < reach) sum += Math.exp(sharp * (nearest - distance))
    return nearest - Math.log(sum) / sharp
  }
}

/**
 * Flat facets that differ in size, outline and tilt, and meet in creases.
 * Near a site the squared distance is a bowl. One field of bowls less another
 * leaves only flat parts, because the curves cancel.
 */
function facets(salt: number, sharp: number): Field {
  const bowls = toNearestSite(salt, sharp)
  const others = toNearestSite(salt + 5, sharp)
  return (x, y) => bowls(x, y) - others(x, y)
}

/**
 * A sheet of kitchen foil, crushed and opened out again: broad facets with finer ones pressed over them.
 * It lies almost flat, so each facet's own tilt picks what it reflects. A ball of it came out one gray below and at its side.
 */
export function crumpledSheet(relief: number): SampleShape {
  // A small facet spans fewer mesh cells, so its creases are rounder. Sharper ones break into teeth.
  const broad = facets(61, 22)
  const middle = facets(71, 10)
  const small = facets(83, 6)
  const crushing = noise(29)
  // Crushing draws the edge in by a different amount at each place, as a share of the size.
  const drawnIn = (salt: number) => {
    const wide = noise(salt)
    const fine = noise(salt + 1)
    return (along: number) => 0.045 + 0.04 * wide(along * 3.4, 0) + 0.018 * fine(along * 11, 0)
  }
  const left = drawnIn(31)
  const right = drawnIn(33)
  const top = drawnIn(35)
  const bottom = drawnIn(37)
  return {
    segments: [even(220), even(200)],
    place: (x, y, width, length) => {
      const size = Math.min(width, length)
      const u = x / size
      const v = y / size
      const fromX = (2 * x) / width - 1
      const fromY = (2 * y) / length - 1
      const crushed = smoothStep(-0.6, 0.5, crushing(u * 2.6, v * 2.6))
      const height = 0.5 * broad(u * 2.7 + 5, v * 2.7 + 5) + 0.42 * middle(u * 7.5 + 3, v * 7.5 + 3) + (0.07 + 0.16 * crushed) * small(u * 16 + 7, v * 16 + 7)
      const fromSide = size * (fromX < 0 ? left : right)(v)
      const fromEnd = size * (fromY < 0 ? top : bottom)(u)
      return {
        x: x - fromX * Math.abs(fromX) ** 5 * fromSide,
        y: y - fromY * Math.abs(fromY) ** 5 * fromEnd,
        z: size * relief * (1.5 + height),
      }
    },
  }
}

// The height at `share` of the way along evenly spaced folds.
function alongFolds(folds: readonly number[], share: number): number {
  const at = share * (folds.length - 1)
  const from = Math.min(folds.length - 2, Math.floor(at))
  const start = folds[from] ?? 0
  const end = folds[from + 1] ?? start
  return start + (end - start) * (at - from)
}

function foldCuts(folds: readonly number[]): readonly number[] {
  const steps = folds.length - 1
  return Array.from({ length: steps * 6 - 1 }, (_, i) => (i + 1) / (steps * 6))
}

/** A sheet that was folded and opened again. Each list gives the heights of its folds, edge to edge, as shares of the width. */
export function creased(across: readonly number[], down: readonly number[]): SampleShape {
  return {
    segments: [foldCuts(across), foldCuts(down)],
    place: (x, y, width, length) => ({ x, y, z: width * (alongFolds(across, x / width) + alongFolds(down, y / length)) }),
  }
}

/** Heavy handmade paper: a torn, wandering outline and a slight cockle. */
export function deckled(cockle: number): SampleShape {
  // How far the torn edge stands in from the box, as a share of the size.
  const torn = (salt: number) => {
    const wide = noise(salt)
    const fine = noise(salt + 1)
    return (along: number) => 0.012 + 0.009 * wide(along / 9, 0) + 0.004 * fine(along / 3, 0)
  }
  const left = torn(5)
  const right = torn(7)
  const top = torn(9)
  const bottom = torn(11)
  const waves = noise(13)
  return {
    segments: [even(140), even(100)],
    place: (x, y, width, length) => {
      const size = Math.min(width, length)
      const u = (2 * x) / width - 1
      const v = (2 * y) / length - 1
      const fromSide = size * (u < 0 ? left : right)(y)
      const fromEnd = size * (v < 0 ? top : bottom)(x)
      return {
        x: x - u * Math.abs(u) ** 24 * fromSide,
        y: y - v * Math.abs(v) ** 24 * fromEnd,
        z: cockle * size * (1 + 0.6 * waves(u * 1.3 + 4, v * 1.3 + 4) + 0.5 * u * v),
      }
    },
  }
}
