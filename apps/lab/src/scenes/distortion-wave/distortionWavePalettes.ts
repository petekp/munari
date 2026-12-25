// Distortion wave palettes — hex/CSS linear sRGB conversion and precomputed
// OKLab stops so the GPU shader stays decoupled from Three.js `Color`.
//
// Ownership: `apps/lab/src/scenes/distortion-wave/`.

export const WAVE_PALETTES = {
  Aurora: ['#FF4FD8', '#A35BFF', '#5B7CFF', '#38D9FF', '#FFD36B', '#FF7A5C'],
  Ocean: ['#3A7BFF', '#2EE6D6', '#7C5CFF', '#1FB6FF', '#B8F2FF'],
  Mint: ['#2BD67B', '#B6FF5C', '#1FC8A9', '#E8FFB0', '#3CE0C0'],
  Ember: ['#FF5A3C', '#FFB23C', '#FF3C8E', '#FFE07A', '#FF7F50'],
  Gold: ['#ffc53d', '#ff9f43', '#ff6b6b'],
} as const

export type WavePalette = keyof typeof WAVE_PALETTES

export function isWavePalette(value: string | undefined): value is WavePalette {
  return value !== undefined && Object.hasOwn(WAVE_PALETTES, value)
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function hexToLinearRgb(hex: string): readonly [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean
  const n = Number.parseInt(full, 16)
  if (!Number.isFinite(n)) return [0.008, 0.008, 0.01]
  return [
    srgbToLinear(((n >> 16) & 255) / 255),
    srgbToLinear(((n >> 8) & 255) / 255),
    srgbToLinear((n & 255) / 255),
  ]
}

export function parseCssColorLinear(css: string): readonly [number, number, number] {
  const trimmed = css.trim()
  if (trimmed.startsWith('#')) return hexToLinearRgb(trimmed)
  const m = trimmed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (m) {
    return [
      srgbToLinear(Math.max(0, Math.min(255, Number(m[1]))) / 255),
      srgbToLinear(Math.max(0, Math.min(255, Number(m[2]))) / 255),
      srgbToLinear(Math.max(0, Math.min(255, Number(m[3]))) / 255),
    ]
  }
  return hexToLinearRgb('#09090b')
}

function linearToOklab([r, g, b]: readonly [number, number, number]): readonly [number, number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    0,
  ]
}

export type LabStop = readonly [number, number, number, number]

function padStops(hexes: readonly string[]): readonly [LabStop, LabStop, LabStop, LabStop, LabStop, LabStop] {
  const labs = hexes.map((h) => linearToOklab(hexToLinearRgb(h)))
  return [
    labs[0]!,
    labs[1 % labs.length]!,
    labs[2 % labs.length]!,
    labs[3 % labs.length]!,
    labs[4 % labs.length]!,
    labs[5 % labs.length]!,
  ]
}

export const PALETTE_LABS = {
  Aurora: padStops(WAVE_PALETTES.Aurora),
  Ocean: padStops(WAVE_PALETTES.Ocean),
  Mint: padStops(WAVE_PALETTES.Mint),
  Ember: padStops(WAVE_PALETTES.Ember),
  Gold: padStops(WAVE_PALETTES.Gold),
} satisfies Record<WavePalette, readonly [LabStop, LabStop, LabStop, LabStop, LabStop, LabStop]>
