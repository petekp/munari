// Stress glass — screen-space glass panes composited over content that changes every frame.
//
// The law: a glass pane shows the content behind it as that content is on the
// frame the pane is drawn (decisions.md #72 premultiplied output; the
// compositor's scene pass feeds every glass pass). A Surface a manual
// presenter has registered is not presented in the scene until that presenter has proved a draw and presented it; once the presenter
// is released the Surface is presented in no scene (`readSurfaceFrameState`).
//
// The fault it guards: a compositor that kept an earlier scene frame, so a
// pane showed a backdrop that had already changed, and a presenter whose
// registration outlived its component. The pixel checks recolor the backdrop
// on every frame, stop it, and read the pane's flat middle against the
// backdrop beside it.
//
// On a fallback (software) adapter the pixel checks are unverified, never
// passed; the registry and presenter checks still run (decisions.md #112:
// pixel verdicts belong on a hardware GPU). On the hosted runner's
// SwiftShader each frame of the 3 full-screen glass passes took 2.6 to
// 2.9 s at 1400 x 900, so the 40 frames the pixel checks need ran past the
// section's 30 s limit before any pixel was read (2026-12-20).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. The panes and the compositor are the lab's `glass` scene modules.
// The frame-state probe is a Surface of its own, because the pane component
// keeps its handle private.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { SceneSurface, SurfaceCanvas, useSurfaceHandle } from '@petepetrash/munari'
import { readSurfaceFrameState, surfaceManualPresenter, type SurfaceManualPresenter } from '@petepetrash/munari/advanced'
import { GlassSdfCompositor, SdfGlassPanel, sdfPanelLabels } from '../glass/glassSdf'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { colorDistance } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

// Panes per pressure step, plus one: 3 at pressure 2 and 9 at the cap, each
// one full-screen glass pass in the compositor.
const PANES_PER_PRESSURE = 1
// One more than a multiple of the palette length, so each run of motion ends on a different color.
const MOTION_FRAMES_PER_PRESSURE = 6
const SETTLE_FRAMES = 3
const READY_LIMIT_MS = 15_000
const PRESENT_LIMIT_MS = 8_000
const REGISTRY_LIMIT_MS = 4_000
// World units per CSS px is 1/PIXELS_PER_UNIT: a 200 x 120 pane is 0.5 x 0.3
// units, so a 4-column grid fits the narrowest viewport the gate uses.
const PIXELS_PER_UNIT = 400
const PANE_WIDTH = 200
const PANE_HEIGHT = 120
const GRID_COLUMNS = 4
const CELL_WIDTH = 1.1
const CELL_HEIGHT = 0.7
const BACKDROP_SIZE: readonly [number, number] = [1, 0.6]
const BACKDROP_Z = -0.4
// The reference reads the backdrop beside the pane, inside the backdrop and
// outside the pane's outline: the pane is 0.25 half-wide, the backdrop 0.5.
const REFERENCE_OFFSET = 0.38
// The flat middle of a pane may pick up the sample's own specular and tint;
// the palette's colors sit at least 150 apart, so 60 keeps the nearer color
// unambiguous.
const MIDDLE_TOLERANCE = 60
const PALETTE = [
  [225, 60, 50],
  [50, 180, 70],
  [50, 90, 220],
  [230, 200, 40],
] as const

const BACKDROP_SHOWN = 'a pane shows the backdrop behind it after the backdrop changed every frame'
const BACKDROP_CHANGED = 'the backdrop behind each pane differs between pauses'

export const CHECKS = [
  'canvas ready',
  'a Surface whose presenter has not drawn is not presented in the scene',
  'a presenter that proved a draw and presented it reads as in the scene and may draw',
  BACKDROP_SHOWN,
  BACKDROP_CHANGED,
  'a removed pane leaves the compositor\'s registry',
  'a released presenter leaves its Surface presented in no scene',
] as const

function paletteAt(pane: number, step: number): readonly [number, number, number] {
  const color = PALETTE[(pane + step) % PALETTE.length]
  if (!color) throw new Error('palette is empty')
  return color
}

function panePosition(index: number): [number, number, number] {
  const column = index % GRID_COLUMNS
  const row = Math.floor(index / GRID_COLUMNS)
  return [(column - (GRID_COLUMNS - 1) / 2) * CELL_WIDTH, -row * CELL_HEIGHT + 0.5, 0]
}

interface Motion {
  step: number
  moving: boolean
}

function Backdrop({ index, motion }: { index: number; motion: Motion }): ReactNode {
  const material = useRef<THREE.MeshBasicMaterial>(null)
  const mesh = useRef<THREE.Mesh>(null)
  const [x, y] = panePosition(index)
  useFrame(({ clock }) => {
    const [r, g, b] = paletteAt(index, motion.step)
    material.current?.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
    mesh.current?.position.set(x + (motion.moving ? Math.sin(clock.elapsedTime * 3 + index) * 0.1 : 0), y, BACKDROP_Z)
  })
  return (
    <mesh ref={mesh} position={[x, y, BACKDROP_Z]}>
      <planeGeometry args={BACKDROP_SIZE} />
      <meshBasicMaterial ref={material} />
    </mesh>
  )
}

interface ProbeDrive {
  on: boolean
}

function FrameStateProbe({ handle, presenter, drive }: { handle: ReturnType<typeof useSurfaceHandle>; presenter: SurfaceManualPresenter; drive: ProbeDrive }): ReactNode {
  useEffect(() => presenter.register(), [presenter])
  useFrame(() => {
    if (!drive.on) return
    presenter.prove()
    presenter.present()
  }, 2)
  return (
    <group position={[0, 5, 0]}>
      <SceneSurface.Root surface={handle}>
        <SceneSurface.HTML size={[8, 8]}><div style={{ width: 8, height: 8 }} /></SceneSurface.HTML>
        <SceneSurface.Mesh
          presentation="manual"
          placement="manual"
          geometry={<planeGeometry args={[0.01, 0.01]} />}
          material={<meshBasicMaterial transparent opacity={0} depthWrite={false} />}
        />
      </SceneSurface.Root>
    </group>
  )
}

export default function GlassSection({ ctx, finish }: StressSectionProps) {
  const count = PANES_PER_PRESSURE * ctx.pressure + 1
  const [paneCount, setPaneCount] = useState(count)
  const [probeOn, setProbeOn] = useState(true)
  const motion = useMemo<Motion>(() => ({ step: 0, moving: true }), [])
  const drive = useMemo<ProbeDrive>(() => ({ on: false }), [])
  const probeHandle = useSurfaceHandle('stress-glass-probe')
  const presenter = useMemo(() => surfaceManualPresenter(probeHandle, 'stress-glass-probe'), [probeHandle])
  const canvasHost = useRef<HTMLDivElement>(null)
  const renderer = useRef<{ render(...args: never[]): void } | null>(null)
  const camera = useRef<THREE.Camera | null>(null)
  const created = useRef(false)

  useStressScript(ctx, finish, async () => {
    const ready = await ctx.until(() => created.current && sdfPanelLabels().length === count, READY_LIMIT_MS)
    ctx.check('canvas ready', ready, ready ? `${count} panes registered` : `${sdfPanelLabels().length} of ${count} panes registered in ${READY_LIMIT_MS} ms`)
    if (!ready) return

    await ctx.frames(2)
    const idle = readSurfaceFrameState(probeHandle)
    ctx.check('a Surface whose presenter has not drawn is not presented in the scene',
      idle.presentation !== 'scene',
      `requestedInScene ${idle.requestedInScene}, canvasMayDraw ${idle.canvasMayDraw}, presentation ${idle.presentation}`)
    drive.on = true
    const presented = await ctx.until(() => {
      const state = readSurfaceFrameState(probeHandle)
      return state.presentation === 'scene' && state.canvasMayDraw
    }, PRESENT_LIMIT_MS)
    const driven = readSurfaceFrameState(probeHandle)
    ctx.check('a presenter that proved a draw and presented it reads as in the scene and may draw', presented,
      `presentation ${driven.presentation}, canvasMayDraw ${driven.canvasMayDraw}, targetInScene ${driven.targetInScene}`)

    if (ctx.adapter === 'software') {
      const reason = 'this is a fallback (software) adapter; pixel verdicts run on a hardware GPU (decisions.md #112)'
      ctx.unverified(BACKDROP_SHOWN, reason)
      ctx.unverified(BACKDROP_CHANGED, reason)
    } else {
      await checkPanePixels()
    }
    await checkRegistry()
  })

  async function checkPanePixels() {
    const canvas = canvasHost.current?.querySelector('canvas')
    const gl = renderer.current
    const view = camera.current
    const faults: string[] = []
    const references: string[][] = []
    let pauses = 0
    const readPause = async (label: string) => {
      motion.moving = false
      await ctx.frames(SETTLE_FRAMES)
      if (!canvas || !gl || !view) return void faults.push(`${label}: no canvas`)
      const rect = canvas.getBoundingClientRect()
      const toClient = (x: number, y: number, z: number) => {
        const ndc = new THREE.Vector3(x, y, z).project(view)
        return { x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height }
      }
      const sampled = await sampleRendered(gl, canvas, (read) => Array.from({ length: paneCount }, (_, pane) => {
        const [x, y] = panePosition(pane)
        const middle = toClient(x, y, 0)
        const beside = toClient(x + REFERENCE_OFFSET, y, BACKDROP_Z)
        return { middle: read(middle.x, middle.y), beside: read(beside.x, beside.y) }
      }))
      if (!sampled) return void faults.push(`${label}: nothing rendered`)
      pauses++
      references.push(sampled.map((pane) => pane.beside.join(',')))
      sampled.forEach((pane, index) => {
        const distance = colorDistance(pane.middle, pane.beside)
        if (pane.middle[3] !== 255 || distance > MIDDLE_TOLERANCE) {
          faults.push(`${label} pane ${index} middle rgba(${pane.middle.join(', ')}) against backdrop rgba(${pane.beside.join(', ')}), ${Math.round(distance)} apart`)
        }
      })
    }
    const motionFrames = MOTION_FRAMES_PER_PRESSURE * ctx.pressure + 1
    const runMotion = async () => {
      motion.moving = true
      for (let frame = 0; frame < motionFrames && !ctx.signal.aborted; frame++) {
        motion.step++
        await ctx.frames(1)
      }
    }
    await runMotion()
    await readPause('first pause')
    await runMotion()
    await readPause('second pause')
    ctx.check(BACKDROP_SHOWN, faults.length === 0 && pauses === 2,
      faults.length === 0 ? `${pauses} pauses, ${paneCount} panes each, within ${MIDDLE_TOLERANCE} of the backdrop` : `${pauses} of 2 pauses read; ${faults.slice(0, 3).join('; ')}`)
    const firstReference = references[0] ?? []
    const secondReference = references[1] ?? []
    const unchanged = firstReference.flatMap((reference, pane) => (reference === secondReference[pane] ? [pane] : []))
    ctx.check(BACKDROP_CHANGED, references.length === 2 && unchanged.length === 0,
      references.length < 2 ? 'a pause was not read' : unchanged.length === 0 ? `${paneCount} backdrops changed color` : `panes ${unchanged.join(', ')} kept one color across the pauses`)
  }

  async function checkRegistry() {
    setPaneCount(count - 1)
    const shrank = await ctx.until(() => sdfPanelLabels().length === count - 1, REGISTRY_LIMIT_MS)
    ctx.check('a removed pane leaves the compositor\'s registry', shrank,
      `${sdfPanelLabels().length} panes registered after removing one of ${count}`)

    drive.on = false
    setProbeOn(false)
    const released = await ctx.until(() => readSurfaceFrameState(probeHandle).presentation !== 'scene', REGISTRY_LIMIT_MS)
    const after = readSurfaceFrameState(probeHandle)
    ctx.check('a released presenter leaves its Surface presented in no scene', released,
      `requestedInScene ${after.requestedInScene}, canvasMayDraw ${after.canvasMayDraw}, presentation ${after.presentation}`)
  }

  const panes = Array.from({ length: paneCount }, (_, index) => index)
  return (
    <div ref={canvasHost}>
      <SurfaceCanvas
        frameloop="always"
        softwareRendering="allow"
        camera={{ position: [0, 0, 10], fov: 22, near: 0.1, far: 100 }}
        style={{ position: 'absolute', inset: 0 }}
        onCreated={(state) => { renderer.current = state.gl; camera.current = state.camera; created.current = true }}
      >
        {Array.from({ length: count }, (_, index) => <Backdrop key={index} index={index} motion={motion} />)}
        {panes.map((index) => (
          <SdfGlassPanel
            key={index}
            label={`stress-glass-${index}`}
            width={PANE_WIDTH}
            height={PANE_HEIGHT}
            px={PIXELS_PER_UNIT}
            params={{ radius: 0.1 }}
            position={panePosition(index)}
            content={<div style={{ width: PANE_WIDTH, height: PANE_HEIGHT }} />}
          />
        ))}
        {probeOn ? <FrameStateProbe handle={probeHandle} presenter={presenter} drive={drive} /> : null}
        <GlassSdfCompositor />
      </SurfaceCanvas>
    </div>
  )
}
