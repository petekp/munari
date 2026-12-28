// Sparkle cases — which finishes tilt, how far, and when one sparkles more than another.
//
// A fine sweep moves the highlight a quarter of a device px a frame, so a
// highlight that falls between pixels shows as a blink. A wide sweep takes it
// across the card's relief and rounded edge, where a lone pixel can light up.

/** The presets whose body or coat is smoother than roughness 0.1. */
export const SMOOTH_FINISHES = ['lacquer-crimson', 'ceramic-celadon', 'glass-clear', 'glass-cobalt', 'glass-crystal']

const PER_PIXEL = 4
const FINE_FRAMES = 17
const EYE_DISTANCE = 240 / Math.tan((21 * Math.PI) / 180)
const LAMP_HEIGHT = 480
/** CSS px the lamp moves for one unit of the fixture's `lamp`. */
const LAMP_UNIT = 255
const STEEP_DEGREES = 30
const BEND_RADIUS = 300
const SHEET_WIDTH = 300

/** A box about the card's middle, below its label, in device px. */
function box(halfWidth, scale) {
  return { x: (320 - halfWidth) * scale, y: 160 * scale, w: 2 * halfWidth * scale, h: 187 * scale }
}

/** CSS px a highlight moves for each radian the card turns under a lamp `lampDistance` away. */
function travelPerRadian(lampDistance) {
  return (2 * lampDistance * EYE_DISTANCE) / (lampDistance + EYE_DISTANCE)
}

function fine(at) {
  return Array.from({ length: FINE_FRAMES }, (_, k) => at((k - (FINE_FRAMES - 1) / 2) / PER_PIXEL))
}

function tilted(degrees, halfWidth) {
  const turn = (degrees * Math.PI) / 180
  const lamp = (LAMP_HEIGHT * Math.tan(2 * turn)) / LAMP_UNIT
  const travel = travelPerRadian(LAMP_HEIGHT / Math.cos(2 * turn))
  return (scale) => ({
    segments: '2x2',
    box: box(halfWidth, scale),
    perPixel: PER_PIXEL,
    frames: fine((pixels) => ['positive', degrees + ((pixels / scale / travel) * 180) / Math.PI, lamp]),
  })
}

const BEND_DEGREES = ((SHEET_WIDTH / BEND_RADIUS) * 180) / Math.PI
/** CSS px the highlight moves on the bent card for each px the lamp moves. */
const BENT_TRAVEL = 1 / (2 * LAMP_HEIGHT) / (1 / BEND_RADIUS + 1 / (2 * LAMP_HEIGHT) + 1 / (2 * EYE_DISTANCE))

/** The frames, box and mesh of each sweep, for a page drawn at `scale` device px a CSS px. */
export const SWEEPS = {
  flat: tilted(0, 147),
  steep: tilted(STEEP_DEGREES, 108),
  bent: (scale) => ({
    segments: '48x2',
    box: box(130, scale),
    perPixel: PER_PIXEL,
    frames: fine((pixels) => ['curl', BEND_DEGREES, pixels / scale / BENT_TRAVEL / LAMP_UNIT]),
  }),
  wide: (scale) => ({
    segments: '2x2',
    box: box(135, scale),
    perPixel: null,
    frames: Array.from({ length: 13 }, (_, k) => ['positive', 2 * (k - 6), 0]),
  }),
}

// In a model of a GGX highlight on flat, bent and rounded cards, a floor of
// 0.0525 blinks at most 1.1 levels more than 0.1 while the highlight widens
// with the bend. Without that widening a lone pixel stands out by 134 levels
// on a ball of 40 px, and by none at 0.1.
const MORE_BLINK = 2
const MORE_LONE = 10

function exceeds(row, against) {
  const blinks = row.blink !== null && row.blink.levels > against.blink.levels + MORE_BLINK
  return blinks || row.lone.levels > against.lone.levels + MORE_LONE
}

/** The rows that sparkle more than the same row `before`, or more on /gpu than on three.js. */
export function compareSparkle(after, before) {
  const same = (rows, row, page) => {
    const match = rows.find((other) => other.page === page && other.preset === row.preset && other.scale === row.scale && other.sweep === row.sweep)
    if (!match) throw new Error('No row to compare with: ' + JSON.stringify({ page, preset: row.preset, scale: row.scale, sweep: row.sweep }))
    return match
  }
  return after.flatMap((row) => [
    ...(before && exceeds(row, same(before, row, row.page)) ? [{ than: 'before', row, against: same(before, row, row.page) }] : []),
    ...(row.page === 'gpu' && exceeds(row, same(after, row, 'three')) ? [{ than: 'three.js', row, against: same(after, row, 'three') }] : []),
  ])
}
