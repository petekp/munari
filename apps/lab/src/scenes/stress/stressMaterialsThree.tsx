// Stress three.js materials — node materials and finishes swapped on many
// Surfaces every few frames, and the pipeline helpers on a renderer of their
// own.
//
// The law: a custom node material returns a capture sample through
// `encodedOutput`, or decodes it and returns it through `premultipliedOutput`,
// and a half-transparent white texel lands on black as 128, the value the page
// composites (decisions.md #5, #72: the unconverted path landed it as 88).
// `applyCornerMask` clears a rounded Surface's corners. A fragment whose alpha
// an 8-bit target stores as one level draws (#119). A SurfaceCanvas draws an
// object only once its pipelines are built, and keeps the last built look
// while a changed material builds, so a switch builds nothing with three's
// blocking call (#81). A node material or finish change changes its mesh's
// material once, so a calm change never reaches the canvas's churn rule,
// which draws a material changed three times in a second with the blocking
// call (finishUniforms.ts, surfaceMaterials.tsx).
// `prebuildPipelines` builds a bake's pipelines ahead and
// `waitForDrawPipelines` skips a draw until they exist, on a renderer
// SurfaceCanvas does not own (#81).
//
// The fault it guards: three 0.186.1 builds a missing pipeline at the draw
// with the blocking `createRenderPipeline`, which froze Genie's first flight
// for 183-250 ms and a cold shader's canvas for 193-207 ms (#76, #81). The
// section counts that call on the device, with a cold draw as the control that
// proves the counter sees it. It also counts each mesh's material changes per
// calm change: a finish that wrote three's `clearcoat` into the material it
// was replacing changed a tile twice (gate:fault stress-page
// finish-version-bump), and with its environment set a frame late, three
// times, which the blocking-build count saw in 5 of 6 runs; a node material
// given premultiplied alpha after paint changed twice (m2, 2026-12-20).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Tiles rotate through four looks: three node materials and a finish.
// The finish presets are the lab copy of `registry/finishes`.

import { useMemo, useRef, useState } from 'react'
import { createSurfaceLight, SceneSurface, SurfaceCanvas } from '@petepetrash/munari'
import { WebGPURenderer } from 'three/webgpu'
import { finishes } from '../material-finishes/recipe/finishes'
import { nextFrame, useStressScript, type StressSectionProps } from './stressHarness'
import {
  CALM_CHANGES, CORNER_RADIUS, FAINT_ALPHA, finishAt, LAND_TOLERANCE, lookAt, LOOKS, READY_LIMIT_MS,
  SWITCHES_PER_PRESSURE, TILE_SIZE, TILES_PER_PRESSURE, TRANSLUCENT_LAND,
} from './stressMaterialsThreeConstants'
import { FaintInk, inkFor } from './stressMaterialsThreeNodes'
import { checkOwnRenderer } from './stressMaterialsThreeOwnRenderer'
import {
  calmChanges, churnSwitches, settleLooks, waitForFirstLooks, type Phase, type Rig,
} from './stressMaterialsThreePhases'
import { tilePosition } from './stressTileGrid'

export const CHECKS = [
  'canvas ready',
  'a translucent capture lands at the page value through every node material',
  'the corner mask clears a rounded Surface\'s corners',
  'a finish draws its body over the backdrop',
  'a one-level alpha fragment draws',
  'no calm material change builds a pipeline with the blocking call',
  'each calm change draws every material it replaces',
  'a calm change changes each mesh\'s material once',
  'no tile shows the backdrop while materials change',
  'a cold draw is seen making a blocking pipeline build',
  'a draw after prebuildPipelines builds no pipeline with the blocking call',
  'waitForDrawPipelines skips draws until the build ends, with no blocking build',
  'prebuildPipelines and waitForDrawPipelines leave the renderer\'s render as they found it',
] as const

// ── the section ──────────────────────────────────────────────────────────

function drawCost(drawMs: readonly number[]): string {
  if (drawMs.length === 0) return 'none'
  const sorted = [...drawMs].sort((a, b) => a - b)
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]?.toFixed(2) ?? '-'
  return `${sorted.length}, median ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${at(1)} ms`
}

export default function MaterialsThreeSection({ ctx, finish }: StressSectionProps) {
  const count = TILES_PER_PRESSURE * ctx.pressure
  const faintIndex = count
  const [phase, setPhase] = useState<Phase>({ calm: 0, switches: 0 })
  const { calm, switches } = phase
  const light = useMemo(() => createSurfaceLight({ size: [200, 200] }), [])
  const canvasHost = useRef<HTMLDivElement>(null)
  const renderer = useRef<WebGPURenderer | null>(null)

  useStressScript(ctx, finish, async () => {
    const readyLimit = performance.now() + READY_LIMIT_MS
    while (!renderer.current && performance.now() < readyLimit && !ctx.signal.aborted) await nextFrame()
    const gl = renderer.current
    const canvas = canvasHost.current?.querySelector('canvas') ?? null
    if (!gl || !canvas) {
      ctx.check('canvas ready', false, `no renderer or canvas in ${READY_LIMIT_MS} ms`)
      return
    }
    const rig: Rig = { gl, canvas, count, faintIndex }
    const shown = await waitForFirstLooks(rig, ctx)
    ctx.check('canvas ready', shown, shown ? `${count} tiles drew a look` : `a tile still showed the backdrop after ${READY_LIMIT_MS} ms`)
    if (!shown) return

    const calmRun = await calmChanges(rig, ctx, setPhase)
    const calmBlocking = calmRun.blockingBuilds
    ctx.check('no calm material change builds a pipeline with the blocking call', (calmBlocking?.calls ?? 0) === 0,
      calmBlocking === null ? 'WebGL 2 fallback: nothing is built ahead' : `${calmBlocking.calls} blocking builds across ${CALM_CHANGES} changes of ${count} tiles: ${calmBlocking.labels.slice(0, 4).join(', ')}`)

    ctx.check('each calm change draws every material it replaces', calmRun.unlanded.length === 0,
      calmRun.unlanded.length === 0 ? `${CALM_CHANGES} changes, each replaced material drawn` : `replaced materials drawn by the limit: ${calmRun.unlanded.join('; ')}`)

    const repeated = calmRun.repeatedChanges
    const calmCost = `; materials settled ${calmRun.settleMs.map((ms) => `${Math.round(ms)}`).join(', ')} ms after each change; screen draws ${drawCost(calmRun.drawMs)}`
    ctx.check('a calm change changes each mesh\'s material once', repeated.length === 0,
      (repeated.length === 0 ? `${CALM_CHANGES} changes of ${count} tiles, no mesh's material changed twice in one` : repeated.slice(0, 4).join('; ')) + calmCost)

    const total = SWITCHES_PER_PRESSURE * ctx.pressure
    const churnRun = await churnSwitches(rig, ctx, total, setPhase)
    const blank = [...calmRun.blankFrames, ...churnRun.blankFrames]
    const frames = calmRun.sampledFrames + churnRun.sampledFrames
    ctx.check('no tile shows the backdrop while materials change', blank.length === 0 && frames > 0,
      (blank.length === 0 ? `${frames} drawn frames, ${count} tiles, ${CALM_CHANGES} calm changes and ${total} churn switches` : `${blank.length} blank tile frames, first: ${blank.slice(0, 4).join('; ')}`) + ` DIAGMISSES ${((globalThis as unknown as { __standInMisses?: string[] }).__standInMisses ?? []).length}: ${((globalThis as unknown as { __standInMisses?: string[] }).__standInMisses ?? []).filter((m) => m.includes('drawn=yes') || /^(switch|calm)/.test(m)).slice(-8).join(' || ')} EARLY ${((globalThis as unknown as { __early?: string[] }).__early ?? []).join(' ')} BUILDS ${((globalThis as unknown as { __builds?: string[] }).__builds ?? []).filter((b) => !b.startsWith('undefined') && !b.startsWith('calm') && !b.startsWith('start')).join(' | ')}`)

    const faults = await settleLooks(rig, ctx, total)
    const named = (list: readonly string[], whole: string) => (list.length === 0 ? whole : list.slice(0, 4).join('; '))
    ctx.check('a translucent capture lands at the page value through every node material', faults.landed.length === 0,
      named(faults.landed, `${count} tiles read ${TRANSLUCENT_LAND} ± ${LAND_TOLERANCE}, across ${LOOKS.length - 1} node and finish looks`))
    ctx.check('the corner mask clears a rounded Surface\'s corners', faults.corners.length === 0, named(faults.corners, `corners of ${CORNER_RADIUS} px arcs read the backdrop`))
    ctx.check('a finish draws its body over the backdrop', faults.bodies.length === 0, named(faults.bodies, 'every finish tile read a lit body'))
    ctx.check('a one-level alpha fragment draws', faults.faint.length === 0, named(faults.faint, 'a 1/255 white fragment drew above the backdrop'))

    await checkOwnRenderer(ctx, CHECKS.slice(CHECKS.indexOf('a cold draw is seen making a blocking pipeline build')))
  })

  return (
    <div ref={canvasHost}>
      <SurfaceCanvas
        frameloop="always"
        softwareRendering="allow"
        orthographic
        camera={{ position: [0, 0, 10], zoom: 1, near: 0.1, far: 100 }}
        lighting={{ key: light }}
        style={{ position: 'fixed', inset: 0 }}
        onCreated={(state) => { if (state.gl instanceof WebGPURenderer) renderer.current = state.gl }}
      >
        <mesh position={[0, 0, -5]}>
          <planeGeometry args={[4000, 4000]} />
          <meshBasicMaterial color="black" toneMapped={false} />
        </mesh>
        {Array.from({ length: count }, (_, tile) => (
          <SceneSurface.Root key={tile} name={`stress-materials-${tile}`} finish={finishes[finishAt(tile, switches + calm)]}>
            <SceneSurface.HTML size={[TILE_SIZE, TILE_SIZE]}>
              <div style={{ width: TILE_SIZE, height: TILE_SIZE, background: 'rgb(255 255 255 / 0.5)' }} />
            </SceneSurface.HTML>
            <SceneSurface.Mesh
              placement="manual"
              frustumCulled={false}
              position={tilePosition(tile)}
              radius={CORNER_RADIUS}
              geometry={<planeGeometry args={[TILE_SIZE, TILE_SIZE]} />}
              material={inkFor(lookAt(tile, switches), calm)}
            />
          </SceneSurface.Root>
        ))}
        <SceneSurface.Root name="stress-materials-faint">
          <SceneSurface.HTML size={[TILE_SIZE, TILE_SIZE]}>
            <div style={{ width: TILE_SIZE, height: TILE_SIZE, background: `rgb(255 255 255 / ${FAINT_ALPHA})` }} />
          </SceneSurface.HTML>
          <SceneSurface.Mesh
            placement="manual"
            frustumCulled={false}
            position={tilePosition(faintIndex)}
            geometry={<planeGeometry args={[TILE_SIZE, TILE_SIZE]} />}
            material={<FaintInk />}
          />
        </SceneSurface.Root>
      </SurfaceCanvas>
    </div>
  )
}
