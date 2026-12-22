// Stress environment bake — live bakes of a changing source while many Surfaces draw.
//
// The law: a live hook bakes at most once per frame and at most
// `maxBakesPerSecond` times a second, and what it baked is what the scene
// reflects once the bake lands (decisions.md #135). `bakeEnvironment` never
// throws: every failure rejects, with `EnvironmentSourceError` for a texture
// source with no drawable image and with the signal's reason when aborted.
// `takeRendererFrames` refuses a renderer that is not initialized and one
// whose frames are already taken.
//
// The fault it guards: a live bake that drew a stale source or twice in a
// frame. #135 states no limit on the gap between scene frames, so the
// harness reports the longest gap and this section judges none.
//
// Ownership: the harness judges and reports the frame gaps; this section owns
// the fixture and its checks. The hook runs on the canvas's renderer. The
// one-shot bake and the frame step run on a renderer the section owns.

import { useMemo, useRef, type ReactNode } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { SurfaceCanvas } from '@petepetrash/munari'
import {
  bakeEnvironment, createCanvasFrameSource, EnvironmentSourceError, FrameSurface, takeRendererFrames, useBakedEnvironment,
  type CanvasFrameSource,
} from '@petepetrash/munari/advanced'
import { nextFrame, useStressScript, type StressSectionProps } from './stressHarness'
import { colorDistance } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

// Frame sources per pressure step: 2 at pressure 1 and 16 at the cap, each
// repainted and uploaded every frame beside the bakes.
const TILES_PER_PRESSURE = 2
const TILE_SIZE = 0.5
const SOURCE_SIZE = 16
// The rate the hook is asked for. 20 a second is the rate Knobs bakes at and
// the one the live-rate probe measured (decisions.md #135).
const BAKES_PER_SECOND = 20
const FACE_SIZE = 32
const SOURCE_SIDE = 8
const READY_LIMIT_MS = 15_000
const BAKE_LIMIT_MS = 10_000
// Two bakes after a change: the first may have started before the change, the
// second cannot have.
const BAKES_AFTER_CHANGE = 2
const RATE_WINDOW_MS = 1500
// Whole bakes allowed beyond rate x window: one at each end of the window.
const RATE_SLACK_BAKES = 2
const MIN_BAKES_IN_WINDOW = 2
// The reflected colors are 255 apart in one channel, so nearer than this is the
// expected color.
const REFLECTION_TOLERANCE = 120
const FRAMES_STEPPED = 3
const ABORT_REASON = 'stress bake aborted'
const SOURCE_COLORS = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
] as const

export const CHECKS = [
  'canvas ready',
  'a live bake reaches the scene: the mirror reflects each source color',
  'a live hook bakes at most once a frame',
  'a live hook bakes no faster than its rate',
  'live bakes keep arriving while the source is marked changed every frame',
  'bakeEnvironment of a drawable source resolves and disposes',
  'bakeEnvironment rejects a texture source with no drawable image with EnvironmentSourceError',
  'bakeEnvironment rejects with the reason of an aborted signal',
  'takeRendererFrames refuses an uninitialized renderer and a second take, and steps the frame',
] as const

interface Shared {
  readonly texture: THREE.DataTexture
  readonly pixels: Uint8Array
  readonly bakes: { frame: number; at: number }[]
  rendererOf: THREE.WebGLRenderer | null
  errors: string[]
}

function equirect(color: readonly [number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(SOURCE_SIDE * (SOURCE_SIDE / 2) * 4)
  const texture = new THREE.DataTexture(data, SOURCE_SIDE, SOURCE_SIDE / 2)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  fill(data, color)
  texture.needsUpdate = true
  return texture
}

function fill(data: Uint8Array, [r, g, b]: readonly [number, number, number]): void {
  for (let at = 0; at < data.length; at += 4) data.set([r, g, b, 255], at)
}

// Tiles sit below the sphere, inside the default camera's view (z 5, 75 degrees):
// 6 to a row 0.7 apart, rows 0.55 apart, at z 2 in front of the sphere.
const TILE_COLUMNS = 6
function tileAt(index: number): [number, number, number] {
  return [((index % TILE_COLUMNS) - (TILE_COLUMNS - 1) / 2) * 0.7, -2.2 - Math.floor(index / TILE_COLUMNS) * 0.55, 2]
}

function Mirror({ shared, tiles }: { shared: Shared; tiles: readonly CanvasFrameSource[] }): ReactNode {
  const material = useMemo(() => new MeshStandardNodeMaterial({ color: '#ffffff', metalness: 1, roughness: 0 }), [])
  const control = useBakedEnvironment({ kind: 'equirect', texture: shared.texture }, {
    faceSize: FACE_SIZE,
    live: { maxBakesPerSecond: BAKES_PER_SECOND },
    afterBake: () => {
      const renderer = shared.rendererOf
      if (renderer instanceof WebGPURenderer) shared.bakes.push({ frame: renderer.info.frame, at: performance.now() })
    },
    onError: (error) => shared.errors.push(`${error.name}: ${error.message}`),
  })
  useFrame(() => {
    control.markChanged()
    tiles.forEach((tile, index) => {
      const context = tile.canvas.getContext('2d')
      if (!context) throw new Error('A 2D context is needed to paint a frame source')
      context.fillStyle = `hsl(${(performance.now() / 4 + index * 40) % 360} 70% 50%)`
      context.fillRect(0, 0, SOURCE_SIZE, SOURCE_SIZE)
      tile.publish()
    })
  })
  return (
    <>
      <mesh material={material}>
        <sphereGeometry args={[1, 48, 24]} />
      </mesh>
      {tiles.map((tile, index) => (
        <FrameSurface key={tile.currentFrame().sourceId} frame={tile} material="unlit" position={tileAt(index)}>
          <planeGeometry args={[TILE_SIZE, TILE_SIZE]} />
        </FrameSurface>
      ))}
    </>
  )
}

async function rejectionOf(run: () => Promise<{ dispose(): void }>): Promise<Error | null> {
  try {
    (await run()).dispose()
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

function abortedBakeReason(renderer: WebGPURenderer): Promise<Error | null> {
  const controller = new AbortController()
  controller.abort(new Error(ABORT_REASON))
  return rejectionOf(() => bakeEnvironment(renderer, { kind: 'equirect', texture: equirect(SOURCE_COLORS[0]) }, { faceSize: 16, signal: controller.signal }))
}

async function checkOwnRenderer(ctx: StressSectionProps['ctx']): Promise<void> {
  const renderer = new WebGPURenderer({ antialias: false })
  const sources: THREE.Texture[] = []
  try {
    const refusedUninitialized = (() => {
      try {
        takeRendererFrames(renderer)
        return false
      } catch {
        return true
      }
    })()
    await renderer.init()

    const source = equirect(SOURCE_COLORS[1])
    sources.push(source)
    const baked = await bakeEnvironment(renderer, { kind: 'equirect', texture: source }, { faceSize: 16 })
    const resolved = baked.faceSize === 16 && baked.texture instanceof THREE.Texture
    baked.dispose()
    baked.dispose()
    ctx.check('bakeEnvironment of a drawable source resolves and disposes', resolved,
      resolved ? 'resolved at face size 16; dispose twice did not throw' : `resolved with face size ${baked.faceSize}`)

    const imageless = new THREE.DataTexture(null, SOURCE_SIDE, SOURCE_SIDE / 2)
    imageless.mapping = THREE.EquirectangularReflectionMapping
    sources.push(imageless)
    const rejection = await rejectionOf(() => bakeEnvironment(renderer, { kind: 'equirect', texture: imageless }, { faceSize: 16 }))
    const isSourceError = rejection instanceof EnvironmentSourceError
    ctx.check('bakeEnvironment rejects a texture source with no drawable image with EnvironmentSourceError', isSourceError,
      isSourceError ? rejection.message : rejection === null ? 'it resolved with no image' : `rejected with ${String(rejection)}`)

    const reason = await abortedBakeReason(renderer)
    const reasonIsAbort = reason?.message === ABORT_REASON
    ctx.check('bakeEnvironment rejects with the reason of an aborted signal', reasonIsAbort,
      reasonIsAbort ? 'rejected with the signal\'s own reason' : reason === null ? 'it resolved' : `rejected with ${String(reason)}`)

    const frames = takeRendererFrames(renderer)
    const second = (() => {
      try {
        takeRendererFrames(renderer)
        return false
      } catch {
        return true
      }
    })()
    if (!frames) {
      ctx.check('takeRendererFrames refuses an uninitialized renderer and a second take, and steps the frame', false,
        'it returned null: this three has no loop of the shape the module expects')
      return
    }
    const before = renderer.info.frame
    for (let step = 0; step < FRAMES_STEPPED; step++) frames.step()
    const advanced = renderer.info.frame - before
    frames.release()
    await nextFrame()
    ctx.check('takeRendererFrames refuses an uninitialized renderer and a second take, and steps the frame',
      refusedUninitialized && second && advanced === FRAMES_STEPPED,
      `uninitialized refused ${refusedUninitialized}, second take refused ${second}, ${advanced} of ${FRAMES_STEPPED} frames advanced`)
  } finally {
    renderer.dispose()
    sources.forEach((texture) => texture.dispose())
  }
}

export default function EnvironmentSection({ ctx, finish }: StressSectionProps) {
  const count = TILES_PER_PRESSURE * ctx.pressure
  const shared = useMemo<Shared>(() => {
    const texture = equirect(SOURCE_COLORS[0])
    const pixels = texture.image.data
    if (!pixels) throw new Error('the source texture has no pixels')
    return { texture, pixels: pixels instanceof Uint8Array ? pixels : new Uint8Array(pixels.buffer), bakes: [], rendererOf: null, errors: [] }
  }, [])
  const tiles = useMemo(() => Array.from({ length: count }, () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SOURCE_SIZE
    return createCanvasFrameSource(canvas, { premultiplyAlpha: false, origin: 'same' })
  }), [count])
  const canvasHost = useRef<HTMLDivElement>(null)

  useStressScript(ctx, finish, async () => {
    const ready = await ctx.until(() => shared.bakes.length > 0, READY_LIMIT_MS)
    ctx.check('canvas ready', ready && shared.errors.length === 0, ready
      ? `first bake after ${shared.bakes.length} bakes, ${shared.errors.length} errors`
      : `no bake in ${READY_LIMIT_MS} ms${shared.errors.length ? `; ${shared.errors.join('; ')}` : ''}`)
    if (!ready) return

    const canvas = canvasHost.current?.querySelector('canvas')
    const renderer = shared.rendererOf
    const faults: string[] = []
    const windowStart = performance.now()
    const bakesAtStart = shared.bakes.length
    for (const color of SOURCE_COLORS) {
      fill(shared.pixels, color)
      shared.texture.needsUpdate = true
      const bakesBefore = shared.bakes.length
      const target = bakesBefore + BAKES_AFTER_CHANGE
      const baked = await ctx.until(() => shared.bakes.length >= target, BAKE_LIMIT_MS)
      if (!baked) {
        faults.push(`color ${color.join(',')}: ${shared.bakes.length - bakesBefore} of ${BAKES_AFTER_CHANGE} bakes in ${BAKE_LIMIT_MS} ms`)
        continue
      }
      await ctx.frames(2)
      if (!canvas || !renderer) {
        faults.push('no canvas')
        continue
      }
      const rect = canvas.getBoundingClientRect()
      const middle = await sampleRendered(renderer, canvas, (read) => read(rect.left + rect.width / 2, rect.top + rect.height / 2))
      if (!middle) faults.push(`color ${color.join(',')}: nothing rendered`)
      else if (colorDistance(middle, color) > REFLECTION_TOLERANCE) faults.push(`reflected rgba(${middle.join(', ')}), expected rgb(${color.join(', ')})`)
    }
    ctx.check('a live bake reaches the scene: the mirror reflects each source color', faults.length === 0,
      faults.length === 0 ? `${SOURCE_COLORS.length} source colors reflected` : faults.slice(0, 3).join('; '))

    await ctx.sleep(RATE_WINDOW_MS)
    const windowEnd = performance.now()
    const inWindow = shared.bakes.slice(bakesAtStart)
    const perFrame = new Map<number, number>()
    for (const bake of shared.bakes) perFrame.set(bake.frame, (perFrame.get(bake.frame) ?? 0) + 1)
    const twice = [...perFrame].filter(([, bakes]) => bakes > 1)
    ctx.check('a live hook bakes at most once a frame', twice.length === 0,
      twice.length === 0 ? `${shared.bakes.length} bakes in ${perFrame.size} frames` : `frames ${twice.slice(0, 4).map(([frame, bakes]) => `${frame} baked ${bakes}`).join(', ')}`)

    const seconds = (windowEnd - windowStart) / 1000
    const allowed = Math.ceil(BAKES_PER_SECOND * seconds) + RATE_SLACK_BAKES
    ctx.check('a live hook bakes no faster than its rate', inWindow.length <= allowed,
      `${inWindow.length} bakes in ${seconds.toFixed(2)} s against ${allowed} allowed at ${BAKES_PER_SECOND} a second`)
    ctx.check('live bakes keep arriving while the source is marked changed every frame', inWindow.length >= MIN_BAKES_IN_WINDOW,
      `${inWindow.length} bakes in the window, at least ${MIN_BAKES_IN_WINDOW} wanted`)

    await checkOwnRenderer(ctx)
  })

  return (
    <div ref={canvasHost}>
      <SurfaceCanvas
        frameloop="always"
        softwareRendering="allow"
        style={{ position: 'absolute', inset: 0 }}
        onCreated={(state) => { shared.rendererOf = state.gl }}
      >
        <Mirror shared={shared} tiles={tiles} />
      </SurfaceCanvas>
    </div>
  )
}
