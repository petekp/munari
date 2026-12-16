// Plume particles — the GPU side of the field: the camera, the grain pool's
// lifetime, and the frame loop that releases due units into it.
//
// The law: a unit is released from a capture only when that capture's anchor
// for it sits where the mirror shows it now, and the mirror hides the unit in
// the frame its grains appear. A unit the pool could not place stays shown.
//
// The fault this replaces, measured 2026-12-15 on the M2: grains restamped
// from each new capture's anchors, so typing that reflowed the centred text
// moved smoke already in flight by +42 to +44 px. Ownership: this file owns
// when units release and the GPU objects' lifetime. Plume.tsx owns the DOM
// and the text ledger; plumeCloud owns the pool.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import {
  useCaptureFrame,
  useCanvasFrame,
  getCanvasViewport,
  type CaptureHandle,
} from '@petepetrash/munari'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/advanced'
import { UNIT_CAP, captureTexelGrid, storeGrid } from './plumeAtlas'
import { GRAIN_CAP, createPlumePool, type PlumePool } from './plumeCloud'
import type { TimedUnit } from './plumeLaw'
import { createPlumeMaterial, createPlumeValues, type PlumeValues } from './plumeNodes'
import { cellGrid, inkRect, pickReleases, sameCentredRect, type Rect } from './plumePoolLaw'
import { FOV, type PlumeEffects, type PlumeTuning } from './plumeTuning'

export interface StageBox {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

export const PLUME_CANVAS_ID = 'plume'

export function PlumeCamera() {
  // SAFETY: Plume's SurfaceCanvas receives a perspective camera. r3f exposes
  // the common Camera base, so the authored camera kind is narrowed here.
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const size = useThree((state) => state.size)
  useEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.height])
  return null
}

/** One unit released into the pool: the clock its smoke and its DOM fade share. */
export interface Release {
  /** The ledger release time this release was for, in ms. */
  readonly releaseAt: number
  /** When the grains' clock started and the mirror hid the unit, in ms. */
  readonly at: number
}

// Glyph ink can leave its span: −0.035em letter spacing and bold overhang
// reach about a twentieth of a line past the box. A tenth of the anchor's
// height covers that, and inkRect stops it at the midpoint to a neighbour.
const INK_PAD = 0.1
// How far a frame's anchor may sit from the mirror's span and still release
// from that frame: under a CSS px, so a stale frame from before a reflow
// never copies ink from the old place.
const LAYOUT_TOLERANCE = 0.5

interface PlumeParticlesProps {
  readonly capture: CaptureHandle
  readonly box: StageBox
  readonly units: readonly TimedUnit[]
  /**
   * The page's record of each unit's release. A unit is due again only when
   * its release time differs from this record's, whichever pool flew it: a
   * pool made again starts empty, and must not replay text already gone.
   */
  readonly released: ReadonlyMap<string, Release>
  readonly due: number
  readonly clearCount: number
  readonly sheet: React.RefObject<HTMLDivElement | null>
  readonly durationMs: number
  readonly effects: PlumeEffects
  readonly tuning: PlumeTuning
  readonly draft: React.RefObject<THREE.Vector2>
  readonly onRelease: (released: ReadonlyMap<string, Release>) => void
  readonly onInFlight: (inFlight: boolean) => void
}

/** The grain pool, its live values and the material its pages draw with. */
export interface PlumeRig {
  readonly pool: PlumePool
  readonly values: PlumeValues
  readonly material: THREE.Material
}

// GPU objects are made by the effect that disposes them, and the cloud draws
// only the ones that effect made: StrictMode runs an effect's cleanup once at
// mount, and objects made during render would be disposed and then drawn.
export function PlumeParticles(props: PlumeParticlesProps) {
  const [rig, setRig] = useState<PlumeRig | null>(null)
  useEffect(() => {
    const pool = createPlumePool()
    const values = createPlumeValues()
    const material = createPlumeMaterial(pool.atlas.texture, values)
    pool.setMaterial(material)
    const made = { pool, values, material }
    setRig(made)
    // The gate reads the pool here. Not on the material's userData: three
    // copies userData as JSON whenever a material is cloned.
    window.__plumePool = made
    return () => {
      if (window.__plumePool === made) window.__plumePool = undefined
      setRig(null)
      material.dispose()
      pool.dispose()
    }
  }, [])
  return rig ? <PlumeCloud rig={rig} {...props} /> : null
}

function PlumeCloud({ rig, capture, box, units, released: releases, due, clearCount, sheet, durationMs, effects, tuning, draft, onRelease, onInFlight }: PlumeParticlesProps & { readonly rig: PlumeRig }) {
  const { pool, values } = rig
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const frames = useCaptureFrame(capture)

  const latest = useRef({ units, releases, pitch: tuning.pitch, onRelease, onInFlight })
  // Releases this cloud made that the page's record does not show yet. The
  // record returns through the canvas's own React root, which flushSync from
  // react-dom does not render, so the next frame could release them again.
  const sent = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    latest.current = { units, releases, pitch: tuning.pitch, onRelease, onInFlight }
    const live = new Set(units.map((unit) => unit.id))
    for (const [id, releaseAt] of sent.current) {
      if (!live.has(id) || releases.get(id)?.releaseAt === releaseAt) sent.current.delete(id)
    }
  })

  // A Restore gives every unit a new release time: its smoke in the air
  // gives way to the replay. A unit deleted from the text keeps its smoke.
  useLayoutEffect(() => {
    const releaseAtOf = new Map(units.map((unit) => [unit.id, unit.releaseAt]))
    pool.retireRearmed((id) => releaseAtOf.get(id))
    invalidate()
  }, [invalidate, pool, units])
  useLayoutEffect(() => {
    if (clearCount === 0) return
    pool.retireAll()
    invalidate()
  }, [clearCount, invalidate, pool])

  // Sliders update the existing material, and ask for one frame when the
  // cloud is at rest; otherwise a demand canvas can show old values.
  useLayoutEffect(() => {
    values.duration.value = durationMs / 1000
    values.stagger.value = tuning.staggerMs / 1000
    values.rise.value = tuning.rise
    values.spread.value = tuning.spread
    values.depth.value = tuning.depth
    values.turbulence.value = tuning.turbulence
    values.billow.value = tuning.billow
    values.shading.value = tuning.shading
    values.depthFog.value = tuning.depthFog
    values.turbulenceSpeed.value = tuning.turbulenceSpeed
    values.draftStrength.value = tuning.draftStrength
    values.particleSize.value = tuning.particleSize
    values.sizeVariation.value = tuning.sizeVariation
    values.particleGrowth.value = tuning.particleGrowth
    values.particleOpacity.value = tuning.particleOpacity
    values.particleSoftness.value = tuning.particleSoftness
    values.lifetimeVariation.value = tuning.lifetimeVariation
    values.sparkAmount.value = tuning.sparkAmount
    values.tint.value = tuning.tint
    values.wisps.value = effects.wisps ? 1 : 0
    values.draftOn.value = effects.draft ? 1 : 0
    values.embers.value = effects.embers ? 1 : 0
    values.smoke.value.set(tuning.particleColor)
    values.ember.value.set(tuning.sparkColor)
    values.paper.value.set(tuning.backgroundColor)
    invalidate()
  }, [durationMs, effects, invalidate, tuning, values])

  // A demand canvas draws only when asked, and neither a new box nor a unit
  // coming due changes anything R3F sees.
  useLayoutEffect(() => invalidate(), [invalidate, box, due])

  const inFlight = useRef(false)
  useCanvasFrame((_, dt) => {
    const now = performance.now()
    values.time.value = now / 1000
    values.draft.value.lerp(draft.current, 1 - Math.exp(-tuning.draftDamping * dt))
    const view = getCanvasViewport(PLUME_CANVAS_ID)
    if (view) screenToPlane(box.left + box.width / 2, box.top + box.height / 2, view, 0, pool.group.position)
    pool.expire(values.time.value, values.duration.value)

    const frame = frames.get()
    const page = sheet.current
    const mirror = page?.querySelector<HTMLElement>('.plume-mirror')
    // SurfaceCanvas draws with three's WebGPURenderer on both backends; R3F
    // types the renderer as WebGLRenderer.
    if (frame?.anchors && mirror && gl instanceof WebGPURenderer &&
      pool.prepare(gl, frame.texture, invalidate)) {
      const anchors = frame.anchors
      const { units: current, releases: page, pitch } = latest.current
      const canvas = gl.domElement.getBoundingClientRect()
      const grid = storeGrid(captureTexelGrid(frame.texture, frame.width, frame.height), gl.getPixelRatio(),
        box.left + box.width / 2 - frame.width / 2 - canvas.left, box.top + box.height / 2 - frame.height / 2 - canvas.top)
      const shown = mirror.getBoundingClientRect()
      const rects = new Map<string, Rect | null>()
      const plan = pickReleases(current, now, (id) => sent.current.get(id) ?? page.get(id)?.releaseAt, (unit, index) => {
        const anchor = anchors[unit.id]
        const span = mirror.querySelector<HTMLElement>(`[data-plume-unit="${unit.id}"]`)
        if (!anchor || !span) return null
        const live = span.getBoundingClientRect()
        const place = { x: live.left - shown.left, y: live.top - shown.top, width: live.width, height: live.height }
        if (!sameCentredRect(anchor, frame, place, shown, LAYOUT_TOLERANCE)) return null
        const before = current[index - 1]
        const after = current[index + 1]
        const rect = inkRect(anchor, before && anchors[before.id], after && anchors[after.id], frame, anchor.height * INK_PAD)
        rects.set(unit.id, rect)
        if (!rect) return 0
        const { cols, rows } = cellGrid(rect.width, rect.height, pitch, GRAIN_CAP)
        return cols * rows
      }, GRAIN_CAP, UNIT_CAP)
      if (plan.picks.length > 0) {
        const released = new Map<string, Release>()
        for (const { unit } of plan.picks) {
          const outcome = pool.release({ unitId: unit.id, releaseAt: unit.releaseAt, clock: values.time.value,
            rect: rects.get(unit.id) ?? null, frame, grid, pitch })
          if (outcome === 'not-placed') break
          released.set(unit.id, { releaseAt: unit.releaseAt, at: now })
        }
        for (const [id, release] of released) sent.current.set(id, release.releaseAt)
        pool.drawCopies(gl, frame.texture)
        // The mirror hides these units in the frame their grains appear. A
        // unit the pool could not place stays shown, and retries; the units
        // after it wait, so smoke leaves in reading order.
        if (released.size > 0) flushSync(() => latest.current.onRelease(released))
        if (released.size < plan.picks.length) invalidate()
      }
      if (plan.more) invalidate()
    }

    const alive = pool.alive()
    if (alive !== inFlight.current) {
      inFlight.current = alive
      latest.current.onInFlight(alive)
    }
  })

  // The smoke leaves with this pool, so the page must not wait on it.
  useEffect(() => () => {
    if (inFlight.current) latest.current.onInFlight(false)
  }, [])

  return <primitive object={pool.group} />
}
