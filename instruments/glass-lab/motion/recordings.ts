// Embedded frames — the player receives the recorded samples and the clocks that chose them together.
import type { Kind, Input } from '../../../apps/lab/src/scenes/glass-lab/glassControlMotion'
export function entry<T>(rows: readonly T[], index: number): T {
  const item = rows[index]
  if (item === undefined) throw Error('Missing recording entry ' + index)
  return item
}
export type Method = 'grab' | 'press'

export type Film = {
  inputs: Input[]
  time: number[]
  consumed: number[]
  uid: string
  grab?: number
  mask?: string
  start?: number
  words?: string[]
  method: Method
  reverse: boolean
  frames: number[][]
  scores: Record<'old' | 'revised', number[]>
  timing: [string, number][]
  title: string
  description: string
}
const dataset = document.getElementById('film')?.textContent
if (!dataset) throw Error('The frame collection is missing')
export const {
  images,
  trials: films,
}: { images: string[]; trials: Record<string, Partial<Record<Kind, Film>>> } = JSON.parse(dataset)
export const kinds: Kind[] = ['switch', 'slider', 'segments']
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(v, b))
