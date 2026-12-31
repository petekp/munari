export interface DragFrame { time: number; hand: number; handAt: number; shown: number; readAt: number; pixels: number | null; moving: boolean }
export interface DragBlock {
  arm: string
  round: number
  frames: DragFrame[]
  captures: { startedAt: number; finishedAt: number; moving: boolean }[]
  settledMs: number | null
  missedBy: number
}
export interface DragRun { card: string; blocks: DragBlock[] }
export function trailsOf(frames: readonly DragFrame[]): number[]
export function summaryOf(block: DragBlock): Record<string, number | null>
export function paceProblems(run: DragRun): string[]
export function reportOf(runs: readonly DragRun[]): string
