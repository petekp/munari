// Stress FrameSurface — caller-owned canvases presented on scene meshes while
// their pixels change every frame.
//
// The law: a frame counts as drawn only when a receipt names it (decisions.md
// #24). A receipt never names a generation the producer has not published,
// receipts for one source never go backwards, and several publications may
// merge into one upload, so the last published frame is the one that must be
// drawn once the producer stops. The texture then shows that frame's pixels.
// `useFrameTexture` gives a `material="none"` child that same texture.
//
// The fault it guards: a texture that took an early write and kept it. The
// decision records 285 writes, 165 real uploads and draws, zero false receipts
// and zero reordering under bursts and CPU stalls; this section repeats that
// shape on every run, with pixels as the second witness.
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Even tiles use the built-in `unlit` material; odd tiles use
// `material="none"` with a child material that reads `useFrameTexture`.

import { forwardRef, useEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { SurfaceCanvas } from '@petepetrash/munari'
import {
  createCanvasFrameSource, FrameSurface, useFrameTexture,
  type CanvasFrameSource, type FrameDrawReceipt,
} from '@petepetrash/munari/advanced'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'
import { tileCenter, tilePosition } from './stressTileGrid'
import { sampleRendered } from './stressThreeFrame'

// Tiles per pressure step: 2 at pressure 1 and 16 at the cap of 8, so the
// canvas uploads and draws up to 16 changing textures every frame.
const TILES_PER_PRESSURE = 2
// Writes per pressure step: each is one repaint and one publish, one a frame,
// the rate at which the decision's burst measurement ran.
const WRITES_PER_PRESSURE = 12
const TILE_SIZE = 64
const SOURCE_SIZE = 16
const READY_LIMIT_MS = 10_000
const DRAWN_LIMIT_MS = 5_000
// Distinct generations a tile must draw while its source changes every frame.
// A texture that took the first write and kept it draws one.
const MIN_DRAWN_GENERATIONS = 3
// The palette's colors sit at least 150 apart in RGB distance, so a read that
// is nearer the expected color than any other is unambiguous.
const PALETTE = [
  [225, 60, 50],
  [50, 180, 70],
  [50, 90, 220],
  [230, 200, 40],
] as const

export const CHECKS = [
  'canvas ready',
  'every tile draws its first frame',
  'receipts name only published frames, in order',
  'receipts keep arriving while the source changes every frame',
  'every source\'s last published frame is drawn',
  'a settled texture shows the source color at each pause',
  'useFrameTexture hands the child the source canvas',
] as const

interface Tile {
  readonly source: CanvasFrameSource
  readonly drawn: number[]
  readonly published: number[]
  childTexture: THREE.Texture | null
  receiptsPastPublished: number
}

function colorAt(tile: number, step: number): readonly [number, number, number] {
  const color = PALETTE[(tile + step) % PALETTE.length]
  if (!color) throw new Error('palette is empty')
  return color
}

function paint(tile: Tile, index: number, step: number): void {
  const context = tile.source.canvas.getContext('2d')
  if (!context) throw new Error('A 2D context is needed to paint a frame source')
  const [r, g, b] = colorAt(index, step)
  context.fillStyle = `rgb(${r}, ${g}, ${b})`
  context.fillRect(0, 0, SOURCE_SIZE, SOURCE_SIZE)
  tile.source.publish()
  tile.published.push(tile.source.currentFrame().generation)
}

const SourceTextureMaterial = forwardRef<THREE.MeshBasicMaterial, { onTexture: (texture: THREE.Texture) => void }>(
  function SourceTextureMaterial({ onTexture }, ref) {
    const map = useFrameTexture()
    useEffect(() => { if (map) onTexture(map) }, [map, onTexture])
    return <meshBasicMaterial ref={ref} map={map} toneMapped={false} />
  },
)

function TileMesh({ tile, index }: { tile: Tile; index: number }): ReactNode {
  const onFrameDrawn = (receipt: FrameDrawReceipt) => {
    tile.drawn.push(receipt.frame.generation)
    const published = tile.published.at(-1) ?? 0
    if (receipt.frame.generation > Math.max(published, tile.source.currentFrame().generation)) tile.receiptsPastPublished++
  }
  const position = tilePosition(index)
  return index % 2 === 0 ? (
    <FrameSurface frame={tile.source} material="unlit" position={position} onFrameDrawn={onFrameDrawn}>
      <planeGeometry args={[TILE_SIZE, TILE_SIZE]} />
    </FrameSurface>
  ) : (
    <FrameSurface frame={tile.source} material="none" position={position} onFrameDrawn={onFrameDrawn}>
      <planeGeometry args={[TILE_SIZE, TILE_SIZE]} />
      <SourceTextureMaterial onTexture={(texture) => { tile.childTexture = texture }} />
    </FrameSurface>
  )
}

export default function FrameSurfaceSection({ ctx, finish }: StressSectionProps) {
  const count = TILES_PER_PRESSURE * ctx.pressure
  const tiles = useMemo<Tile[]>(() => Array.from({ length: count }, () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SOURCE_SIZE
    return {
      source: createCanvasFrameSource(canvas, { premultiplyAlpha: false, origin: 'same' }),
      drawn: [],
      published: [],
      childTexture: null,
      receiptsPastPublished: 0,
    }
  }), [count])
  const canvasHost = useRef<HTMLDivElement>(null)
  const renderer = useRef<{ render(...args: never[]): void } | null>(null)
  const created = useRef(false)

  useStressScript(ctx, finish, async () => {
    tiles.forEach((tile, index) => paint(tile, index, 0))
    const ready = await ctx.until(() => created.current && tiles.every((tile) => tile.drawn.length > 0), READY_LIMIT_MS)
    ctx.check('canvas ready', created.current, created.current ? 'onCreated fired' : `no onCreated in ${READY_LIMIT_MS} ms`)
    const undrawn = tiles.flatMap((tile, index) => (tile.drawn.length === 0 ? [index] : []))
    ctx.check('every tile draws its first frame', ready, ready ? `${count} tiles drew` : `tiles ${undrawn.join(', ')} drew nothing in ${READY_LIMIT_MS} ms`)
    if (!ready) return

    const allDrawn = () => tiles.every((tile) => (tile.drawn.at(-1) ?? -1) === tile.source.currentFrame().generation)
    const pixelFaults: string[] = []
    let pauses = 0
    const readPause = async (step: number) => {
      const settled = await ctx.until(allDrawn, DRAWN_LIMIT_MS)
      const canvas = canvasHost.current?.querySelector('canvas')
      const gl = renderer.current
      if (!settled || !canvas || !gl) return void pixelFaults.push(`step ${step}: ${settled ? 'no canvas' : 'last frames not drawn'}`)
      const sampled = await sampleRendered(gl, canvas, (read) => {
        const rect = canvas.getBoundingClientRect()
        return tiles.map((_, index) => {
          const { x, y } = tileCenter(index, rect)
          return read(x, y)
        })
      })
      if (!sampled) return void pixelFaults.push(`step ${step}: nothing rendered`)
      pauses++
      sampled.forEach((pixel, index) => {
        const expected = colorAt(index, step)
        const other = colorAt(index, step + 1)
        if (!drewColor(pixel, expected, other)) {
          pixelFaults.push(`step ${step} tile ${index} read rgba(${pixel.join(', ')}), expected rgb(${expected.join(', ')})`)
        }
      })
    }

    const writes = WRITES_PER_PRESSURE * ctx.pressure
    const pauseAt = new Set([Math.floor(writes / 3), Math.floor((writes * 2) / 3)])
    for (let step = 1; step <= writes && !ctx.signal.aborted; step++) {
      tiles.forEach((tile, index) => paint(tile, index, step))
      if (pauseAt.has(step)) await readPause(step)
      else await ctx.frames(1)
    }
    const drained = await ctx.until(allDrawn, DRAWN_LIMIT_MS)
    if (drained) await readPause(writes)

    const misordered = tiles.flatMap((tile, index) => {
      const backwards = tile.drawn.some((generation, at) => at > 0 && generation < (tile.drawn[at - 1] ?? 0))
      return backwards || tile.receiptsPastPublished > 0 ? [index] : []
    })
    ctx.check('receipts name only published frames, in order', misordered.length === 0, misordered.length === 0
      ? `${tiles.reduce((sum, tile) => sum + tile.drawn.length, 0)} receipts over ${count} sources`
      : `tiles ${misordered.join(', ')} drew a generation backwards or ahead of the producer`)

    const distinct = tiles.map((tile) => new Set(tile.drawn.filter((generation) => generation > 0)).size)
    const starved = distinct.flatMap((generations, index) => (generations < MIN_DRAWN_GENERATIONS ? [index] : []))
    ctx.check('receipts keep arriving while the source changes every frame', starved.length === 0,
      `${writes} writes a tile; distinct generations drawn ${Math.min(...distinct)} to ${Math.max(...distinct)}${starved.length ? `; tiles ${starved.join(', ')} below ${MIN_DRAWN_GENERATIONS}` : ''}`)

    ctx.check('every source\'s last published frame is drawn', drained, drained
      ? `${count} sources drew generation ${tiles[0]?.source.currentFrame().generation}`
      : tiles.flatMap((tile, index) => ((tile.drawn.at(-1) ?? -1) === tile.source.currentFrame().generation ? [] : [`tile ${index} drew ${tile.drawn.at(-1)} of ${tile.source.currentFrame().generation}`])).slice(0, 6).join('; '))

    ctx.check('a settled texture shows the source color at each pause', pixelFaults.length === 0 && pauses === pauseAt.size + 1,
      pixelFaults.length === 0 ? `${pauses} pauses, ${count} tiles each` : `${pauses} of ${pauseAt.size + 1} pauses read; ${pixelFaults.slice(0, 4).join('; ')}`)

    const textureless = tiles.flatMap((tile, index) => (index % 2 === 1 && tile.childTexture?.image !== tile.source.canvas ? [index] : []))
    ctx.check('useFrameTexture hands the child the source canvas', textureless.length === 0, textureless.length === 0
      ? `${Math.floor(count / 2)} material="none" tiles sampled their source canvas`
      : `tiles ${textureless.join(', ')} got another image`)
  })

  return (
    <div ref={canvasHost}>
      <SurfaceCanvas
        frameloop="always"
        softwareRendering="allow"
        orthographic
        camera={{ position: [0, 0, 10], zoom: 1, near: 0.1, far: 100 }}
        style={{ position: 'absolute', inset: 0 }}
        onCreated={(state) => { renderer.current = state.gl; created.current = true }}
      >
        {tiles.map((tile, index) => <TileMesh key={tile.source.currentFrame().sourceId} tile={tile} index={index} />)}
      </SurfaceCanvas>
    </div>
  )
}
