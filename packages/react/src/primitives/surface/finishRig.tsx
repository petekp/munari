// Finish rig — the key, rim and environments a SurfaceCanvas lights its
// finishes with, shared by every finish on the canvas.
//
// The law: three's WebGPU renderer reads a light's uniforms once per frame,
// so every finish on a canvas is lit by the same lights at the same values
// (measured 2026-11-26: on one shared set of lights, cards whose rigs
// differed all drew under the rig that placed the lights last). A finish
// that wants more or less light scales them in its own shader
// (finishLightingModel.ts). The lights stay out of the scene and reach only
// finish materials through `material.lightsNode`, so the scene's own
// materials and lights are untouched.
//
// The studio was tuned in viewport CSS terms over match-dom cards: the key
// stands `z` CSS px in front of the plane the mesh stands on, and its power
// scales with the squared height (a point key) or its form factor (a
// softbox), so the irradiance under it holds at any world scale. Every
// match-dom mesh stands at the same depth, so every finish places the
// lights at the same values; a finish on a mesh at another depth moves them
// for every finish drawn after it in that frame (unmeasured).
//
// The costs a finish pays before its first frame live here: one environment
// bake per environment kind the canvas uses, after the renderer initializes, and
// for a softbox key, the LTC tables (softboxTables.ts), loaded on first use.
// A panel (finishPanel.ts) loads its code on first use, and its canvas bakes
// the room without the fill panel. Finishes keep the room and panel they have
// until both have landed, then change to them in one build.
//
// Ownership: this module owns the light objects, the environment bakes and
// their placement. It loads with the finish code, and finishLoader.tsx gives
// each canvas its rig. SurfaceFinishMaterial asks for what its finish needs
// and places the lights before it draws.

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import * as THREE from 'three'
import { RectAreaLightNode, WebGPURenderer, type LightsNode } from 'three/webgpu'
import { lights as lightsNodeOf } from 'three/tsl'

import { keepLoading, lazyModule, type LazyModule } from '@munari/core'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { hexToLinearRgb } from '../../lib/linearColor'
import type { KeySheenUniforms } from './finishKeyLight'
import type { FinishPanel } from './finishPanel'
import { keyOf, placeKeyLight } from './keyLightPlacement'
import { resolveRim, type ResolvedRim } from './rimLight'
import { attachSurfaceLight, isSurfaceLight, KEY_COLOR, KEY_HEIGHT_PX, type KeyLight, type ReflectedPanel, type SurfaceLight, type SurfaceLighting } from './surfaceLight'
import { disposeScene, studioScene, type EnvironmentKind, type StudioRoom } from './studioRoom'
import type { SurfaceRenderFrame } from './surfaceFrame'
import type { BakedEnvironment, bakeEnvironment } from '../environment/bakeEnvironment'

// ── studio values ──────────────────────────────────────────────────────

// The irradiance under the studio key, the rim's, and the environment's
// intensity, at which the 17 finish presets were tuned on m2 (2026-11-24 to
// 11-26) and which brightness 1 names. By eye, unmeasured.
const STUDIO_KEY_POWER = 1.55
const STUDIO_RIM_POWER = 1.2
const STUDIO_ENVIRONMENT = 1.35
// A bake blur this small keeps the panels' edges, which a coat at roughness
// 0.02 reflects. By eye, unmeasured.
const STUDIO_BLUR = 0.01

export type KeyKind = 'point' | 'softbox'

// ── code loaded on demand ─────────────────────────────────────────────

// three's RectAreaLight needs its LTC tables, 2 × 64² half-float texels
// (softboxTables.ts), before a softbox key compiles. Loaded once per page, on
// the first softbox key. A load that fails leaves the key a point light
// rather than holding a finish that waits for it, and the key becomes a
// softbox once a retry loads them.
const softboxCode = lazyModule(
  () => import('./softboxTables').then((code) => {
    RectAreaLightNode.setLTC(code.softboxTables())
    return code
  }),
  'the softbox tables could not load, so a key light with a `size` lights finishes as a point.',
)
const softboxLoaded = () => softboxCode.state() !== null && !softboxCode.failed()

const panelCode = lazyModule(
  () => import('./finishPanel'),
  'the code for `lighting.panel` could not load, so finishes draw without the panel.',
)

// The key and rim stand in CSS px above the page, which needs a perspective
// camera to place them; under any other camera only the environment lights
// a finish.
let warnedUnlitCamera = false
function warnUnlitCamera(): void {
  if (warnedUnlitCamera || !isDevelopmentRuntime()) return
  warnedUnlitCamera = true
  console.warn('[munari] finishes under an orthographic camera are lit by the environment only: the canvas key and rim lights need a perspective camera.')
}

// ── the rig ────────────────────────────────────────────────────────────

interface StudioLighting {
  readonly key: SurfaceLight | KeyLight
  readonly rim: ResolvedRim
  readonly panel: ReflectedPanel | null
  readonly environmentIntensity: number
}

export function studioLightingOf(lighting: Exclude<SurfaceLighting, 'none'>): StudioLighting {
  const { key = {}, panel = null, environmentIntensity = 1 } = lighting === 'studio' ? {} : lighting
  return { key, rim: resolveRim(lighting), panel, environmentIntensity }
}

const _below = new THREE.Vector3()

/**
 * Luminance that gives irradiance `power` straight under the center of a
 * `width` × `height` rectangle `distance` away: four times the corner form
 * factor of a parallel rectangle, times π.
 */
function softboxLuminance(power: number, width: number, height: number, distance: number): number {
  const x = width / 2 / distance
  const y = height / 2 / distance
  const sx = Math.sqrt(1 + x * x)
  const sy = Math.sqrt(1 + y * y)
  const cornerFormFactor = ((x / sx) * Math.atan(y / sx) + (y / sy) * Math.atan(x / sy)) / (2 * Math.PI)
  return power / (Math.PI * 4 * cornerFormFactor)
}

/** The room and panel a finish is built with. Its identity changes only when a finish must be rebuilt. */
export interface Reflection {
  /** Null when the bake failed. */
  readonly environment: THREE.Texture | null
  readonly panel: FinishPanel | null
}

/** What a finish material reads from its canvas's rig. */
export interface FinishRig {
  /** The key's kind now; a change rebuilds every finish on the canvas. */
  keyKind(): KeyKind
  /** The lights a finish material on this canvas is lit by. */
  lightsNode(kind: KeyKind): LightsNode
  /** What a finish of this environment reflects: null until its first room lands, and unchanged while a later one is prepared. */
  reflection(environment: EnvironmentKind): Reflection | null
  environmentIntensity(): number
  /** Start the bake this finish needs, the softbox tables when the key is one, and the panel's code when there is one. */
  prepare(environment: EnvironmentKind): void
  /** Whether a card's first finish, reflecting `environment`, can compile with everything the current lighting needs. */
  ready(environment: EnvironmentKind): boolean
  /** Called when a bake or load lands, the key's kind changes, or the panel comes or goes. */
  subscribe(listener: () => void): () => void
  /** Place the lights over `frame`'s mesh and write the key's own uniforms for its sheen and scatter. */
  place(frame: SurfaceRenderFrame, key: KeySheenUniforms): void
}

export function createFinishRig(renderer: WebGPURenderer, invalidate: () => void, bakeScene: typeof bakeEnvironment) {
  let lighting: StudioLighting = studioLightingOf('studio')
  let detach: (() => void) | null = null
  const point = new THREE.PointLight(undefined, 0, 0, 2)
  const softbox = new THREE.RectAreaLight(undefined, 0, 1, 1)
  const rim = new THREE.DirectionalLight(undefined, 0)
  const nodes = {
    point: lightsNodeOf([point, rim]),
    softbox: lightsNodeOf([softbox, rim]),
  } satisfies Record<KeyKind, LightsNode>
  // Null after a bake that failed: the finish draws without an environment.
  const environments = new Map<StudioRoom, THREE.Texture | null>()
  const bakes = new Map<StudioRoom, BakedEnvironment | null>()
  const reflections = new Map<EnvironmentKind, Reflection>()
  // The environments the canvas's finishes have asked for.
  const used = new Set<EnvironmentKind>()
  const listeners = new Set<() => void>()
  // Aborted and replaced by dispose, so a bake still running stops and one
  // that lands after it is dropped, and a rig whose effects run again
  // (Strict Mode, <Activity>) bakes afresh.
  let lifetime = new AbortController()
  const changed = () => {
    for (const listener of [...listeners]) listener()
    invalidate()
  }
  const wantsSoftbox = () => Boolean(keyOf(lighting.key).size) && !softboxCode.failed()
  // The kind the finishes compile with: a softbox only once its tables are in.
  const keyKind = (): KeyKind => (wantsSoftbox() && softboxLoaded() ? 'softbox' : 'point')
  let lastKind = keyKind()
  // One set of uniforms for the rig's life, so a panel taken away and given
  // back needs no new shader.
  let panelNodes: FinishPanel | null = null
  const panel = () => {
    if (!lighting.panel) return null
    const code = panelCode.state()
    if (code && code !== 'unavailable') panelNodes ??= code.createFinishPanel()
    return panelNodes
  }
  let hadPanel = lighting.panel !== null
  // A panel whose code could not load leaves the room as it is without one.
  const roomOf = (environment: EnvironmentKind): StudioRoom =>
    lighting.panel && panelCode.state() !== 'unavailable' ? 'empty' : environment
  const reflection = (kind: EnvironmentKind): Reflection | null => {
    const held = reflections.get(kind) ?? null
    const room = roomOf(kind)
    const nodes = panel()
    if (!environments.has(room) || (room === 'empty' && !nodes)) return held
    const environment = environments.get(room) ?? null
    if (held?.environment === environment && held.panel === nodes) return held
    const next = { environment, panel: nodes }
    reflections.set(kind, next)
    return next
  }
  // Each code this lighting has needed, asked for until it loads or the rig is
  // disposed, with the function that stops asking.
  const loads = new Map<LazyModule<object>, () => void>()
  const loadCode = (code: LazyModule<object>, settled: () => void) => {
    if (loads.has(code)) return
    const unsubscribe = code.subscribe(settled)
    const stopAsking = keepLoading(code)
    loads.set(code, () => {
      stopAsking()
      unsubscribe()
    })
  }
  const loadPanel = () => {
    if (!lighting.panel) return
    loadCode(panelCode, () => {
      bakeRooms()
      changed()
    })
  }
  // The key's latest size. A key that loses its size still lights the finishes
  // that wait for their point-lit shader as a softbox.
  let softboxSize: KeyLight['size']
  const loadSoftbox = () => {
    if (keyOf(lighting.key).size) loadCode(softboxCode, changed)
  }

  const bake = (room: StudioRoom) => {
    if (bakes.has(room)) return
    bakes.set(room, null)
    const { signal } = lifetime
    const scene = studioScene(room)
    void bakeScene(renderer, { kind: 'scene', scene }, { blurRadians: STUDIO_BLUR, signal })
      .finally(() => disposeScene(scene))
      .then((baked) => {
        if (signal.aborted) return baked.dispose()
        bakes.set(room, baked)
        environments.set(room, baked.texture)
        changed()
      }, (error: Error) => {
        if (signal.aborted) return
        console.error('[munari] a finish environment could not be baked, so finishes draw without it.', error)
        environments.set(room, null)
        changed()
      })
      .catch(reportError)
  }
  const bakeRooms = () => used.forEach((environment) => bake(roomOf(environment)))

  const rig: FinishRig = {
    keyKind,
    lightsNode: (kind) => nodes[kind],
    reflection,
    environmentIntensity: () => STUDIO_ENVIRONMENT * lighting.environmentIntensity,
    prepare(environment) {
      used.add(environment)
      bakeRooms()
      loadSoftbox()
      loadPanel()
    },
    ready: (environment) => reflection(environment) !== null && (!wantsSoftbox() || softboxLoaded()),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    place(frame, uniforms) {
      if (lighting.panel) panel()?.place(lighting.panel, frame)
      // SAFETY: SurfaceCanvas creates a PerspectiveCamera unless the scene
      // asks for an orthographic one; isPerspectiveCamera checks it below.
      const camera = frame.camera as THREE.PerspectiveCamera
      if (!camera.isPerspectiveCamera) return warnUnlitCamera()
      const key = keyOf(lighting.key)
      const placed = placeKeyLight(frame, camera, key)
      if (!placed) return
      const { position, right, up, forward, worldPerCss } = placed
      const height = (key.z ?? KEY_HEIGHT_PX) * worldPerCss
      const power = STUDIO_KEY_POWER * (key.brightness ?? 1)

      point.color.setRGB(...hexToLinearRgb(key.color ?? KEY_COLOR))
      softbox.color.copy(point.color)
      point.position.copy(position)
      point.intensity = power * height * height
      const kind = keyKind()
      softboxSize = key.size ?? softboxSize
      if (softboxSize) {
        const width = Math.max(softboxSize[0], 1) * worldPerCss
        const tall = Math.max(softboxSize[1], 1) * worldPerCss
        softbox.position.copy(position)
        softbox.width = width
        softbox.height = tall
        softbox.up.copy(up)
        softbox.lookAt(_below.copy(position).addScaledVector(forward, height))
        softbox.intensity = softboxLuminance(power, width, tall, height)
      }

      // A directional light shines from its position toward its target,
      // which stays at the world origin.
      const [towardRight, towardUp, out] = lighting.rim.toward
      rim.position.set(0, 0, 0).addScaledVector(right, towardRight).addScaledVector(up, towardUp).addScaledVector(forward, -out)
      rim.color.setRGB(...hexToLinearRgb(lighting.rim.color))
      rim.intensity = STUDIO_RIM_POWER * lighting.rim.brightness
      // The renderer read world matrices before this draw began.
      point.updateMatrixWorld()
      softbox.updateMatrixWorld()
      rim.updateMatrixWorld()

      uniforms.position.value.copy(position).applyMatrix4(camera.matrixWorldInverse)
      uniforms.intensity.value.copy(point.color).multiplyScalar(point.intensity)
      if (kind !== lastKind) {
        lastKind = kind
        queueMicrotask(changed)
      }
    },
  }

  // Every move redraws a demand canvas; a change of the key's kind, or a
  // panel that comes or goes, also tells the finishes to rebuild.
  const lightingChanged = () => {
    loadSoftbox()
    loadPanel()
    bakeRooms()
    const kind = keyKind()
    const hasPanel = lighting.panel !== null
    if (kind === lastKind && hasPanel === hadPanel) return invalidate()
    lastKind = kind
    hadPanel = hasPanel
    changed()
  }
  return {
    rig,
    /**
     * Take the canvas's current `lighting`: a value write, which keeps the
     * baked rooms. Written during render, so the finishes rendering
     * after it read the same key; `connect` runs the effects.
     */
    configure(next: StudioLighting) {
      lighting = next
    },
    /**
     * Run the effects of the last `configure`: load the softbox tables a key
     * with a `size` needs, and the code and room a panel needs, rebuild the finishes when the
     * key's kind changed or the panel came or went, and draw a frame. A plain key object has no handle to report a change.
     */
    apply: lightingChanged,
    connect() {
      const handles = [isSurfaceLight(lighting.key) ? lighting.key : null, lighting.panel?.at ?? null]
      const detachers = handles.map((handle) => handle && attachSurfaceLight(handle, lightingChanged))
      detach = () => detachers.forEach((release) => release?.())
      lightingChanged()
      return () => {
        detach?.()
        detach = null
      }
    },
    dispose() {
      lifetime.abort()
      lifetime = new AbortController()
      detach?.()
      detach = null
      loads.forEach((stop) => stop())
      loads.clear()
      for (const target of bakes.values()) target?.dispose()
      bakes.clear()
      environments.clear()
      reflections.clear()
      used.clear()
      listeners.clear()
    },
  }
}

/** Re-render when the rig's readiness, key kind or reflection changes. */
export interface FinishRigState {
  readonly ready: boolean
  readonly keyKind: KeyKind
}

export function useFinishRigState(rig: FinishRig | null, environment: EnvironmentKind): FinishRigState {
  const subscribe = useMemo(() => rig?.subscribe ?? (() => () => {}), [rig])
  const keyKind = useSyncExternalStore<KeyKind>(subscribe, () => rig?.keyKind() ?? 'point', () => 'point')
  const ready = useSyncExternalStore(subscribe, () => rig?.ready(environment) ?? true, () => false)
  // The reflection's identity is a snapshot too, so a room or panel that lands
  // re-renders even when readiness reads the same at both renders, and the
  // material is rebuilt with it.
  useSyncExternalStore(subscribe, () => rig?.reflection(environment) ?? null, () => null)
  useEffect(() => rig?.prepare(environment), [rig, environment])
  return { ready, keyKind }
}
