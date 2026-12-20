// Stress materials (/gpu) rig — what the checks share: the rig, the video fixture and the pixel reads.
//
// Owns the rig the section hands every check, the generated video source, and the manual draws that read cell samples back from the canvas.

import { createGpuDataTexture, createSurfaceLight, type GpuRenderer, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { drawAndRead } from './stressGpuFrame'
import { type StressSectionProps } from './stressHarness'
import { colorDistance, type CanvasRead } from './stressPixels'
import { CANVAS_ID, CELL_GRID, CENTER_SAMPLE, DRAW_LIMIT_MS, EXACT_COLOR_DISTANCE, OUTSIDE_SAMPLE_PX, SAMPLE_FRACTIONS, VIDEO_GREEN, VIDEO_REFRESH_MS, VIDEO_SIZE } from './stressMaterialsGpuConstants'
import { type DomTextureHandles } from './stressMaterialsGpuCells'
import { type Variant, UNFIT_ATTRIBUTE_CELLS } from './stressMaterialsGpuVariants'

export function solidTexels(color: readonly [number, number, number]): Uint8Array<ArrayBuffer> {
  const texels = new Uint8Array(new ArrayBuffer(16))
  for (let texel = 0; texel < 4; texel++) texels.set([color[0], color[1], color[2], 255], texel * 4)
  return texels
}

export type CellSamples = readonly (readonly number[])[]

export function sampleCell(read: CanvasRead, box: DOMRect): CellSamples {
  const inside = SAMPLE_FRACTIONS.flatMap((fy) => SAMPLE_FRACTIONS.map((fx) => read(box.left + box.width * fx, box.top + box.height * fy)))
  const midX = box.left + box.width / 2
  const midY = box.top + box.height / 2
  const outside = [
    read(box.left - OUTSIDE_SAMPLE_PX, midY), read(box.right + OUTSIDE_SAMPLE_PX, midY),
    read(midX, box.top - OUTSIDE_SAMPLE_PX), read(midX, box.bottom + OUTSIDE_SAMPLE_PX),
  ]
  return [...inside, ...outside]
}

export function centerDrawn(cell: CellSamples): boolean {
  return (cell[CENTER_SAMPLE]?.[3] ?? 0) > 0
}

export function largestMove(a: CellSamples, b: CellSamples): number {
  return a.reduce((largest, sample, index) => Math.max(largest, colorDistance(sample, b[index] ?? sample)), 0)
}

export function describe(color: readonly number[]): string {
  return `rgba(${color.join(', ')})`
}

export interface VideoFixture {
  readonly video: HTMLVideoElement
  readonly stop: () => void
}

export function startVideo(): VideoFixture {
  const source = document.createElement('canvas')
  source.width = VIDEO_SIZE
  source.height = VIDEO_SIZE
  const context = source.getContext('2d')
  const paint = () => {
    if (!context) return
    context.fillStyle = `rgb(${VIDEO_GREEN.join(', ')})`
    context.fillRect(0, 0, VIDEO_SIZE, VIDEO_SIZE)
  }
  paint()
  const timer = window.setInterval(paint, VIDEO_REFRESH_MS)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = source.captureStream(30)
  void video.play().catch(() => undefined)
  return {
    video,
    stop: () => {
      window.clearInterval(timer)
      video.pause()
      video.srcObject = null
    },
  }
}

export interface Rig {
  readonly ctx: StressSectionProps['ctx']
  readonly renderer: GpuRenderer
  readonly statuses: { readonly current: (SurfaceStatus | null)[] }
  readonly cells: { readonly current: (HTMLDivElement | null)[] }
  readonly canvasHost: { readonly current: HTMLDivElement | null }
  readonly refusals: { readonly current: Set<string> }
  readonly deviceErrors: { readonly current: string[] }
  readonly domHandles: { readonly current: DomTextureHandles | null }
  readonly dataTexture: ReturnType<typeof createGpuDataTexture>
  readonly video: { current: VideoFixture | null }
  readonly light: ReturnType<typeof createSurfaceLight>
  readonly setFrameloop: (frameloop: 'demand' | 'manual') => void
  readonly setAssignment: (assignment: readonly Variant[]) => void
}

export interface UnlitBaseline {
  readonly samples: readonly CellSamples[]
  readonly drift: number
}

/** Every Surface but the one whose vertex attributes are withheld, which never reaches the scene, is in the scene. */
export const allInScene = ({ statuses }: Rig) => statuses.current.every((status, cell) => UNFIT_ATTRIBUTE_CELLS.includes(cell) || status?.presentation === 'scene')

export async function drawManual(rig: Rig): Promise<CanvasRead | null> {
  const { ctx, canvasHost, setFrameloop } = rig
  setFrameloop('manual')
  await ctx.frames(2)
  const canvas = canvasHost.current?.querySelector('canvas')
  const frame = canvas ? await drawAndRead(CANVAS_ID, canvas) : null
  setFrameloop('demand')
  return frame
}

export async function readCells(rig: Rig): Promise<readonly CellSamples[] | null> {
  const frame = await drawManual(rig)
  if (!frame) return null
  return rig.cells.current.map((cell) => (cell ? sampleCell(frame, cell.getBoundingClientRect()) : []))
}

/** Each of `cells` read over a CELL_GRID of points inside its box, 3 px from each edge. */
export async function readCellGrids(rig: Rig, cells: readonly number[]): Promise<readonly CellSamples[] | null> {
  const frame = await drawManual(rig)
  if (!frame) return null
  const [columns, rows] = CELL_GRID
  return cells.map((cell) => {
    const box = rig.cells.current[cell]?.getBoundingClientRect()
    if (!box) return []
    const points: (readonly number[])[] = []
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        points.push(frame(box.left + 3 + (box.width - 6) * column / (columns - 1), box.top + 3 + (box.height - 6) * row / (rows - 1)))
      }
    }
    return points
  })
}

/** The mean color distance between two reads of the same points. */
export function meanMove(a: CellSamples, b: CellSamples): number {
  if (a.length === 0) return 0
  return a.reduce((total, sample, index) => total + colorDistance(sample, b[index] ?? sample), 0) / a.length
}

export async function readCenter(rig: Rig, cell: number): Promise<readonly number[] | null> {
  const frame = await drawManual(rig)
  const box = rig.cells.current[cell]?.getBoundingClientRect()
  return frame && box ? frame(box.left + box.width / 2, box.top + box.height / 2) : null
}

export async function readUntil(rig: Rig, cell: number, expected: readonly number[]): Promise<readonly number[] | null> {
  const limit = performance.now() + DRAW_LIMIT_MS
  let last: readonly number[] | null = null
  while (performance.now() < limit && !rig.ctx.signal.aborted) {
    last = await readCenter(rig, cell)
    if (last && colorDistance(last, expected) < EXACT_COLOR_DISTANCE) return last
  }
  return last
}

export const readsAs = (pixel: readonly number[] | null, expected: readonly number[]) => pixel !== null && colorDistance(pixel, expected) < EXACT_COLOR_DISTANCE
