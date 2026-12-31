// Surface effects — runs the effects a `/gpu` Surface lists.
//
// The law: an effect belongs to the Surface and not to its material, so it is
// kept beside the material slot and draws with any. Changed options update the
// running effect, and only a kind that leaves the list is freed. A card that
// lands keeps what it draws until it has landed (`lib/landingEffects.ts`).
//
// The scene shows a material only once the effects can draw beside it, so a
// card seldom lifts dark and lights up later. An effect whose code or pipeline
// fails holds nothing back, and none holds a material for longer than
// LONGEST_HOLD_MS: until 2026-12-30 an edge light whose download hung kept its
// card on the page for as long as it hung. An effect that comes later fades in.
//
// Ownership: `surfaceSlots.ts` syncs and frees them, `surfaceUpload.ts` and
// `surfaceTick.ts` wait for them, and `surfaceTick.ts` places their draws.
// `surfaceEffect.ts` holds what an effect is.

import { CURRENT_CAPTURE_WAIT_MS } from '@munari/core'
import { landingEffects } from '../lib/landingEffects'
import type { GpuDrawItem } from './gpuDrawTypes'
import { freeAfterFrame, hostInternals } from './host'
import type { EffectDraws, EffectFrame, EffectKind, EffectRuntime, SurfaceEffect } from './surfaceEffect'
import type { SurfaceGpuState } from './surfaceResources'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { GpuMaterial } from './webgpu'

export interface RunningEffect {
  options: unknown
  readonly runtime: EffectRuntime<unknown>
}

export type RunningEffects = Map<EffectKind<unknown>, RunningEffect>

const NONE: readonly SurfaceEffect[] = []
/** A lift waits this long for a current capture, so an effect holds one no longer. Each material has a wait of its own, on the host's frame clock. */
const LONGEST_HOLD_MS = CURRENT_CAPTURE_WAIT_MS

/** Whether the scene still draws a card that heads for the page. The render that lands a card syncs its effects before the crossing hears of the landing, so its own props answer first. */
function isLanding<T>(surface: SurfaceRuntime<T>): boolean {
  const { crossing: { phase }, inputs: { activeInScene } } = surface
  return phase === 'landing' || (phase === 'gl' && !(activeInScene && surface.headedToScene()))
}

/** The effects the card draws, or will once they load: its list, or while it lands the ones it drew. */
export function cardEffects<T>(surface: SurfaceRuntime<T>): readonly SurfaceEffect[] {
  const { gpu, props } = surface
  if (!props.drawInScene || !isLanding(surface)) return props.effects
  return landingEffects([...gpu.effects].map(([kind, { options }]) => ({ kind, options })), props.effects)
}

/** Starts, updates and frees effects to match the Surface's list and the canvas's lighting. `wake` runs when the code of one settles. */
export function syncEffects<T>(surface: SurfaceRuntime<T>, wake: () => void): void {
  const { gpu, props, source, inputs: { host } } = surface
  const { renderer } = host
  // Nothing frees an effect made for a Surface that has given its capture back.
  const wanted = props.drawInScene && renderer && source ? cardEffects(surface) : NONE
  for (const [kind, { runtime }] of gpu.effects) {
    if (wanted.some((effect) => effect.kind === kind)) continue
    gpu.effects.delete(kind)
    freeAfterFrame(host, runtime)
  }
  if (!renderer) return
  const environment = {
    renderer,
    changed() {
      if (!surface.mounted) return
      host.invalidate()
      surface.reconcileWorkClaim()
    },
    redraw: () => hostInternals.get(host)?.drawBeforePaint(),
  }
  for (const { kind, options } of wanted) {
    const running = gpu.effects.get(kind)
    if (running) {
      if (running.options !== options) running.runtime.update(options)
      running.options = options
      continue
    }
    if (kind.needsKeyLight && host.lighting === 'none') continue
    const runtime = kind.load(wake)?.createEffect(environment, options)
    if (!runtime) continue
    gpu.effects.set(kind, { options, runtime })
    runtime.setLate?.(surface.crossing.phase === 'gl')
    runtime.follow?.(gpu.materialSlot?.material ?? null, gpu.geo)
  }
  // The map's order is the list's, whichever loaded first: the card draws from it.
  for (const { kind } of wanted) {
    const running = gpu.effects.get(kind)
    if (!running) continue
    gpu.effects.delete(kind)
    gpu.effects.set(kind, running)
  }
}

/** Tells the effects which material and plane the card draws with. */
export function followCard<T>({ effects, materialSlot, geo }: SurfaceGpuState<T>): void {
  for (const { runtime } of effects.values()) runtime.follow?.(materialSlot?.material ?? null, geo)
}

/** Whether the effects let the scene show `material`: none still loads or builds for it, or they have held it for LONGEST_HOLD_MS since it was built. */
export function effectsLetShow<T>(surface: SurfaceRuntime<T>, material: GpuMaterial, nowMs: number): boolean {
  const { gpu, inputs: { host } } = surface
  let areSettled = true
  const building: EffectRuntime<unknown>[] = []
  for (const { kind } of cardEffects(surface)) {
    if (kind.needsKeyLight && host.lighting === 'none') continue
    const runtime = gpu.effects.get(kind)?.runtime
    // Each is asked, so all of them build at once.
    const isSettled = runtime ? runtime.isSettled(material) : kind.load.failed()
    areSettled &&= isSettled
    if (runtime && !isSettled) building.push(runtime)
  }
  const isBuilt = material.isReady()
  if (areSettled) gpu.heldSince.delete(material)
  else if (isBuilt && !gpu.heldSince.has(material)) gpu.heldSince.set(material, nowMs)
  const isHeld = !areSettled && (!isBuilt || effectsHold(gpu, material, nowMs))
  if (surface.crossing.phase === 'lifting') {
    for (const { runtime } of gpu.effects.values()) runtime.setLate?.(!isHeld && building.includes(runtime))
  }
  return !isHeld
}

/** Whether `material` still waits at `nowMs` for effects that were not ready when the scene last asked. */
export function effectsHold<T>({ heldSince }: SurfaceGpuState<T>, material: GpuMaterial, nowMs: number): boolean {
  const since = heldSince.get(material)
  return since !== undefined && nowMs - since < LONGEST_HOLD_MS
}

/** The draws of the Surface's effects this frame. Steps their fades, so it runs once a frame. */
export function effectDraws<T>(frame: EffectFrame<T>): Required<EffectDraws> {
  const { surface, engine } = frame.tick
  const { gpu } = surface
  const behind: GpuDrawItem[] = []
  const front: GpuDrawItem[] = []
  // The canvas's lighting can come on under a Surface that is already in the scene.
  const listed = cardEffects(surface)
  const areSynced = gpu.effects.size === listed.length && listed.every(({ kind }) => gpu.effects.has(kind))
  if (!areSynced) engine.syncSurfaceEffects(surface)
  for (const { runtime } of gpu.effects.values()) {
    frame.tick.frame.usesKeyLight ||= runtime.readsKeyLight
    const drawn = runtime.draws(frame)
    if (drawn?.behind) behind.push(...drawn.behind)
    if (drawn?.front) front.push(...drawn.front)
    if (runtime.isMoving?.()) surface.setFrameClaim(true)
  }
  return { behind, front }
}

/** Whether a listed effect draws with the key light. One whose code has not loaded counts, since its first draw may. */
export function effectsReadKeyLight(effects: readonly SurfaceEffect[], running: RunningEffects): boolean {
  return effects.some(({ kind }) => running.get(kind)?.runtime.readsKeyLight ?? true)
}

/** How far the effects draw past the card's box, CSS px. */
export function effectsReach(running: RunningEffects): number {
  let reach = 0
  for (const { runtime } of running.values()) reach = Math.max(reach, runtime.reach)
  return reach
}

/** Whether a landing waits at `now` for an effect to fade out. */
export function effectsHoldLanding(running: RunningEffects, now: number): boolean {
  let holds = false
  for (const { runtime } of running.values()) if (runtime.holdsLanding?.(now)) holds = true
  return holds
}

/** Whether an effect fades in once the page lets the content go. */
export function effectsFadeIn(running: RunningEffects): boolean {
  return [...running.values()].some(({ runtime }) => runtime.holdsLanding !== undefined)
}

/** How much of the content's own CSS shadow the effects leave at `altitude`, CSS px. */
export function cssShadowShare(running: RunningEffects, altitude: number): number {
  let share = 1
  for (const { runtime } of running.values()) share = Math.min(share, runtime.cssShadowWeight?.(altitude) ?? 1)
  return share
}

/** The loader of the capture that holds the CSS shadow apart, when an effect that can draw in its place fades that shadow. */
export function cssShadowCapture(effects: readonly SurfaceEffect[]) {
  return effects.find(({ kind, options }) => kind.cssShadow?.fades(options) && !kind.load.failed())?.kind.cssShadow?.load ?? null
}
