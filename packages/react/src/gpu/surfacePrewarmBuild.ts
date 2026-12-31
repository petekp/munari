// Surface prewarm build — makes the pipelines of `/gpu` Surfaces that have not
// lifted yet.
//
// The law: each card is made by the code that makes a lifting Surface's, then
// dropped. Its pipelines stay in the renderer's cache under the keys that
// Surface will ask for, so nothing here names a pipeline. A pipeline that fails
// leaves the cache, and the Surface builds it again at its lift.
//
// Each renderer has one queue, for the cards at rest and the cards
// `Surface.Prewarm` names. It builds one card at a time, when the page is idle
// and the canvas draws nothing, since Safari stops a drawing page for each new
// pipeline. A lift stops the queue before its next draw. A canvas that never
// stops drawing builds nothing ahead. With one animated card beside 50 at rest,
// builds that did not wait stopped the page for about 6 s in all as it loaded,
// against 0.5 s without them (M5, 2 loads, 2026-12-30). Cards that would ask for the same pipelines are one build: the second
// makes nothing. A card that lifts or unmounts leaves the queue. What any lift
// needs comes first, and the four-sample versions of a turned card come last.
// A card whose code or textures cannot be downloaded leaves the queue too, and
// builds at its lift.
//
// A card on the page gets the pad draw only when its content has a CSS shadow
// or outline as its turn comes. A named card has no content to read, so it gets
// the pad.
//
// Ownership: `SurfacePrewarm.tsx` says which cards wait; `solidFrames.ts`
// builds the four-sample versions.

import { measureSurfaceChrome } from '@munari/core'
import { resolveFinish } from '../primitives/surface/surfaceFinish'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import { finishVariantKey } from './finishKind'
import { panelOf } from './gpuGeometry'
import { canvasRests, type GpuHost } from './host'
import { createManifestDriver, usesUnlitSurfaceShader, type MaterialManifest } from './manifest'
import { whenIdle } from './solidFrames'
import { listedEffects, type SurfaceEffect } from './surfaceEffect'
import { cssShadowCapture } from './surfaceEffects'
import { selectSurfaceMaterial, type SurfaceMaterialSlot } from './surfaceMaterialSlot'
import { finishModule } from './surfaceModuleLoaders'
import { createPlaneGeometry } from './surfacePlane'
import type { AnyMaterialManifest, CardAhead } from './SurfacePrewarm'
import { loadPadDraw, padOutset } from './surfaceSlots'
import type { GpuMaterial, GpuMaterialFactory, GpuRenderer } from './webgpu'

/** A card's draws, read when its turn comes. */
interface CardPlan {
  readonly card: CardAhead
  readonly lighting: SurfaceLighting
  readonly drawsPad: boolean
  readonly fadesCssShadow: boolean
  /** The effects it draws under this lighting. */
  readonly effects: readonly SurfaceEffect[]
  /** Equal for cards that draw with the same pipelines. */
  readonly key: string
}

interface BuildQueue {
  readonly waiting: Set<CardAhead>
  readonly built: Set<string>
  readonly drained: Set<() => void>
  isRunning: boolean
  /** Whether a card so far turns, and whether one reads what is drawn behind it. */
  turns: boolean
  readsBackdrop: boolean
}

type MaterialOwner = Parameters<typeof selectSurfaceMaterial>[0]['owner']

interface StandIn {
  /** Whether nothing it asked for is still building. It asks for what is missing. */
  settled(): boolean
  dispose(): void
}

/** Makes a draw, waits until it has settled, and drops it. `make` gets the function to run whenever one of its builds ends. */
async function buildDraw(make: (wake: () => void) => StandIn): Promise<void> {
  let wake = () => {}
  const draw = make(() => wake())
  try {
    await new Promise<void>((resolve) => {
      wake = () => { if (draw.settled()) resolve() }
      wake()
    })
  } finally {
    draw.dispose()
  }
}

function factoryOf({ materialFactory, material }: CardAhead): GpuMaterialFactory | undefined {
  if (materialFactory || !material) return materialFactory
  return createManifestDriver(asManifest(material)).factory
}

function asManifest(material: AnyMaterialManifest): MaterialManifest<unknown> {
  // SAFETY: `pack` runs only on `initial` here, and one manifest declares both for the same values.
  return material as MaterialManifest<unknown>
}

const ids = new WeakMap<object, number>()
let idCount = 0

function idOf(value: SurfaceEffect['kind'] | AnyMaterialManifest | GpuMaterialFactory): number {
  const id = ids.get(value) ?? ++idCount
  ids.set(value, id)
  return id
}

function materialKey({ finish, materialFactory, material }: CardAhead, lighting: SurfaceLighting): string {
  if (finish) return finishVariantKey(resolveFinish(finish), panelOf(lighting) !== undefined)
  const source = materialFactory ?? material
  if (!source) return 'unlit'
  return String(idOf(source))
}

function planCard(card: CardAhead, lighting: SurfaceLighting): CardPlan {
  const { motion, hasSegments, chromeEl } = card
  const effects = listedEffects(card.effects).filter(({ kind }) => !kind.needsKeyLight || lighting !== 'none')
  const chrome = chromeEl && measureSurfaceChrome(chromeEl)
  const drawsPad = !chrome || padOutset(chrome) > 0
  const hasCssShadow = !chrome || chrome.shadow.length > 0
  const fadesCssShadow = cssShadowCapture(effects) !== null && drawsPad && hasCssShadow
  const key = JSON.stringify([materialKey(card, lighting), effects.map(({ kind }) => idOf(kind)), fadesCssShadow, drawsPad, motion, hasSegments])
  return { card, lighting, drawsPad, fadesCssShadow, effects, key }
}

/** The module, or an error when it cannot load, so that a card built without it does not count as built. */
async function loaded<T>(module: { settled(): Promise<T | null> }): Promise<T> {
  const mod = await module.settled()
  if (mod === null) throw new Error('Its code could not load.')
  return mod
}

async function selectMaterial(renderer: GpuRenderer, { card, lighting }: CardPlan): Promise<SurfaceMaterialSlot | null> {
  const { finish } = card
  const finishMod = finish ? await loaded(finishModule) : null
  const owner: MaterialOwner = { materialSlot: null, uploadedMaterial: null }
  selectSurfaceMaterial({
    owner, renderer, finish, finishMod, hasPanel: panelOf(lighting) !== undefined, factory: factoryOf(card), uniforms: undefined, invalidate() {},
  })
  return owner.materialSlot
}

async function buildPad(renderer: GpuRenderer, material: GpuMaterial, { drawsPad }: CardPlan): Promise<void> {
  if (!drawsPad || usesUnlitSurfaceShader(material)) return
  const mod = await loaded(loadPadDraw)
  await buildDraw((wake) => {
    const pad = mod.createSurfacePad(renderer, wake)
    return { settled: () => pad.drawsUnder(material) !== undefined, dispose: pad.dispose }
  })
}

async function buildEffect({ kind, options }: SurfaceEffect, renderer: GpuRenderer, material: GpuMaterial, { card: { motion, hasSegments } }: CardPlan): Promise<void> {
  const bends = motion === 'bends' || (hasSegments === true && motion !== 'none' && !material.deformsVertices)
  const code = await loaded(kind.load)
  await buildDraw((wake) => {
    const effect = code.createEffect({ renderer, changed: wake, redraw() {} }, options)
    const plane = createPlaneGeometry(renderer.device, 1, 1)
    plane.deformed = bends
    return {
      settled: () => effect.prewarm(material, plane),
      dispose() {
        effect.dispose()
        plane.dispose()
      },
    }
  })
}

async function buildShadowApart(renderer: GpuRenderer, _material: GpuMaterial, { effects, fadesCssShadow }: CardPlan): Promise<void> {
  const capture = fadesCssShadow ? cssShadowCapture(effects) : null
  if (capture) await (await loaded(capture)).prewarmShadowApart(renderer)
}

const idle = (rests = false) => new Promise<void>((resolve) => { whenIdle(resolve, rests) })

/** Waits until the material is ready. False once its card leaves, or once a download it needs has failed: that one is tried again without end. */
async function becomesReady(material: GpuMaterial, isWanted: () => boolean): Promise<boolean> {
  let isReady = false
  const ready = material.ready.then(() => { isReady = true })
  while (!isReady) {
    await Promise.race([ready, idle()])
    if (!isWanted() || material.unavailable?.()) return false
  }
  return true
}

/** Builds what the card draws with at one sample per pixel, and returns whether it built all of it. Stops between two draws once `isWanted` is false. */
async function buildCard(host: GpuHost, renderer: GpuRenderer, queue: BuildQueue, plan: CardPlan, isWanted: () => boolean): Promise<boolean> {
  const slot = await selectMaterial(renderer, plan)
  if (!slot) return false
  try {
    const { material } = slot
    if (!await becomesReady(material, isWanted)) return false
    queue.turns ||= plan.card.motion !== 'none' || material.deformsVertices === true
    queue.readsBackdrop ||= material.needsBackdrop === true
    const buildEach = plan.effects.map((effect): typeof buildPad => (...on) => buildEffect(effect, ...on))
    for (const build of [buildPad, ...buildEach, buildShadowApart]) {
      while (isWanted() && !canvasRests(host)) await idle()
      if (!isWanted()) return false
      await build(renderer, material, plan)
    }
    return true
  } finally {
    slot.release()
  }
}

async function runQueue(host: GpuHost, renderer: GpuRenderer, queue: BuildQueue): Promise<void> {
  const { waiting, built } = queue
  const isCurrent = () => host.renderer === renderer
  let hasWorked = false
  await idle()
  do {
    // A card that starts to wait during the loop is visited too, and one that leaves is not.
    for (const card of waiting) {
      if (hasWorked) await idle(canvasRests(host))
      while (isCurrent() && !canvasRests(host)) await idle()
      if (!isCurrent()) return
      const isWanted = () => isCurrent() && waiting.has(card)
      if (!isWanted()) continue
      try {
        const plan = planCard(card, host.lighting)
        hasWorked = !built.has(plan.key)
        if (hasWorked && await buildCard(host, renderer, queue, plan, isWanted)) built.add(plan.key)
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('[munari/gpu] a Surface could not be built ahead, so it builds at its first lift.', error)
      }
      waiting.delete(card)
    }
    if (queue.turns) await renderer.prepareSolidFrames(queue.readsBackdrop)
    else await idle()
    if (!isCurrent()) return
  } while (waiting.size > 0)
  queue.isRunning = false
  // Apart, so an `onReady` that throws does not stop the others.
  for (const listener of queue.drained) queueMicrotask(listener)
  queue.drained.clear()
}

const queues = new WeakMap<GpuRenderer, BuildQueue>()

/**
 * Builds the pipelines of `cards` for the host's renderer. `onBuilt` runs once no card waits, with each pipeline built
 * or failed. Returns the function that takes the cards out of the queue: a build that runs finishes its current draw.
 */
export function buildAhead(host: GpuHost, cards: readonly CardAhead[], onBuilt?: () => void): () => void {
  const { renderer } = host
  if (!renderer) return () => {}
  const queue = queues.get(renderer) ?? { waiting: new Set(), built: new Set(), drained: new Set(), isRunning: false, turns: false, readsBackdrop: false }
  queues.set(renderer, queue)
  const asks = cards.map((card) => ({ ...card }))
  for (const ask of asks) queue.waiting.add(ask)
  if (onBuilt) queue.drained.add(onBuilt)
  if (!queue.isRunning) {
    queue.isRunning = true
    void runQueue(host, renderer, queue)
  }
  return () => {
    for (const ask of asks) queue.waiting.delete(ask)
    if (onBuilt) queue.drained.delete(onBuilt)
  }
}
