import type { SurfaceFinish } from '@petepetrash/munari/gpu'
import { aluminumBlue, finishes, glassCobalt, paperColdPress, polymerCharcoal, type FinishPreset } from '../../../registry/finishes/finishes'

export const VIEW = { width: 640, height: 480 }
export const SHEET = { width: 300, height: 220, left: 170, top: 130 }
export const CAMERA_FOV = 42

/**
 * 'negative' and 'positive' are the flat sheet turned to each face of the fold, 'tangent' the flat sheet laid against
 * the curl at one point, and 'turned' the flat sheet turned clockwise on the page.
 */
export type Shape = 'flat' | 'negative' | 'positive' | 'fold' | 'curl' | 'tangent' | 'turned'

const params = new URLSearchParams(location.search)
const preset = params.get('preset')
const BRUSHED_TURN = Math.PI / 5

function isPreset(name: string | null): name is FinishPreset {
  return name !== null && Object.hasOwn(finishes, name)
}

function finishFor(name: string | null): SurfaceFinish {
  if (isPreset(name)) return finishes[name]
  if (name === 'paper') return paperColdPress
  if (name === 'metal') return { ...aluminumBlue, anisotropy: { amount: 0.9, rotation: BRUSHED_TURN } }
  if (name === 'glass') return glassCobalt
  if (name === 'satin-glass') return { ...glassCobalt, roughness: 0.2 }
  return name === 'gloss' ? { ...polymerCharcoal, roughness: 0.2 } : polymerCharcoal
}

/** Device px a CSS px. */
export const scale = Number(params.get('scale') ?? 1)
/** The key's height above the page, CSS px. */
export const lampHeight = Number(params.get('lampHeight') ?? 240)
export const axis = params.get('axis') === 'x' ? 'x' : 'y'
export const isMetal = preset === 'metal'
export const spin = isMetal ? BRUSHED_TURN : 0
const { detail = null, ...base } = finishFor(preset)
export const finish: SurfaceFinish = {
  ...base,
  detail: detail && params.has('grain') ? { ...detail, angle: Number(params.get('grain')) } : detail,
  side: params.has('frontOnly') ? 'front' : 'double',
}
const [columns = 2, rows = 2] = (params.get('segments') ?? '2x2').split('x').map(Number)
export const segments = [columns, rows] as const

export interface Point {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** Where the point (x, y) of the folded sheet stands, from its centre with y up. */
export function foldPoint(x: number, y: number, radians: number): Point {
  const u = axis === 'y' ? x * Math.cos(radians) : x
  const v = axis === 'x' ? y * Math.cos(radians) : y
  const c = Math.cos(spin)
  const s = Math.sin(spin)
  return { x: u * c - v * s, y: u * s + v * c, z: axis === 'x' ? Math.abs(y) * Math.sin(radians) : -Math.abs(x) * Math.sin(radians) }
}

/** Where the point (x, y) of a sheet curled through `radians` stands, from its centre with y up. */
export function curlPoint(x: number, y: number, radians: number): Point {
  const radius = SHEET.width / radians
  return { x: radius * Math.sin(x / radius), y, z: radius * (Math.cos(x / radius) - 1) }
}

/** The flat sheet that touches the curl `along` px right of its centre: its turn about y, and where its own centre stands. */
export function tangentPose(along: number, radians: number): { readonly turn: number } & Point {
  const turn = (along * radians) / SHEET.width
  const at = curlPoint(along, 0, radians)
  return { turn, x: at.x - along * Math.cos(turn), y: 0, z: at.z + along * Math.sin(turn) }
}
