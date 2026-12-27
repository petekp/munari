// Object looks — which built look each object draws, and when it asks for
// a new one.
//
// The law: an object keeps its last look until its new one is built, and the
// objects that asked in one draw switch in one draw. A light that changes how
// every card is lit therefore changes them together. An object with a look to
// show waits for its turn to build (surfaceCompileRunner.ts); one that would
// draw nothing builds at once, and no other waits for it. While the canvas
// keeps showing the scene's state before, such an object is built for that
// state first, so it shows with the others instead of after them: a card
// added 100 ms after an environment change stayed blank for 356 ms, against
// 198 ms when every build started in one frame (m5, 2026-12-26). Once
// the new state has waited LONGEST_ARRIVALS_MS, an object that arrives is
// built for it and is blank until it shows. Cards that kept arriving would
// otherwise hold the new state back for good.
//
// Ownership: this module moves each object's record from look to look. The
// records and stand-ins are surfaceHold.ts's, the builds
// surfaceCompileRunner.ts's, and the draws surfaceCompile.ts's.

import type * as THREE from 'three'
import { crossings, passMaterials, type Drawable } from './surfaceCompileBuild'
import type { BuildRunner } from './surfaceCompileRunner'
import { bundleOf, canShow, isReady, isReadyFor, LONGEST_WAIT_MS, NOTHING, standIn, UNSEEN_MS, type BuiltLooks, type HeldObject, type Look } from './surfaceHold'
import { crossingKey, objectStateKey, pipelineKey, sharedKey } from './surfacePipelineKey'

/** A draw that asks for looks for the scene as `signature` names it. */
export interface AskingDraw {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  readonly signature: string
  readonly now: number
}

/** What a draw asks a look for: an object, and the key of the look it wants. */
export interface WantedLook {
  readonly object: Drawable
  readonly record: HeldObject
  readonly key: string
}

/** The state of the scene the canvas shows until every look for the new one is built. */
export interface ShownScene {
  readonly signature: string
  /** A build can still be made for it. */
  readonly isBuildable: boolean
  /** A new presenter is being built for it. Switched now, it would stay blank for a second build. */
  readonly awaitsPresenter: boolean
  /** The new state has waited long, so an object that arrives now is built for that one. */
  readonly isLeaving: boolean
}

export interface SceneAsked {
  /** A look is missing, so the draw shows the state before. */
  readonly keepsShown: boolean
  /** An object draws nothing until the new state shows. */
  readonly leavesBlank: boolean
}

/** What the looks one draw asks for have in common. */
interface Asking {
  /** The scene the canvas shows until they are built. */
  readonly shownSignature: string
  readonly batch: Set<Look>
  /** An object that has waited long builds without taking turns. */
  readonly hurries: boolean
}

export function createObjectLooks(builds: BuildRunner, looks: BuiltLooks, invalidate: () => void) {
  const { release } = looks
  /**
   * The look `object` waits for: the one `key` names, or, once it has waited long, the one it already waits for. The
   * object shows its last look meanwhile if that was built for the shown scene. The builds start in the draw's
   * `takeTurn`.
   */
  const ask = ({ object, record, key }: WantedLook, { scene, camera, signature, now }: AskingDraw, { shownSignature, batch, hurries }: Asking): Look => {
    const isFirstAsk = record.waitingSince === null || now - record.pendingAsked >= LONGEST_WAIT_MS
    const waitingSince = isFirstAsk ? now : (record.waitingSince ?? now)
    const waitedLong = now - waitingSince >= LONGEST_WAIT_MS
    record.waitingSince = waitingSince
    record.pendingAsked = now
    const { pending } = record
    if (pending && (pending.key === key || (waitedLong && canShow(pending, object, signature)))) return pending
    release(pending)
    const showsLast = standIn(object, record, shownSignature) !== NOTHING
    const materials = passMaterials(object.material, record.presenter)
    const keys = [...materials.map((material) => sharedKey(object, material, signature, false)), ...crossings(materials).map(({ built, flags }) => crossingKey(object, built, flags, signature))]
    const isReused = looks.has(keys)
    const look: Look = { key, objectStateKey: objectStateKey(object), signature, materials, bothSides: new Map(), keys, isReused, built: isReused, batch: showsLast ? batch : new Set(), canStandIn: true }
    if (!look.built) look.batch.add(look)
    record.pending = look
    builds.buildInTurn({
      scene,
      camera,
      object,
      materials,
      signature,
      objectStateKey: look.objectStateKey,
      urgent: !showsLast || isReused || (hurries && waitedLong),
      resolve() {
        look.built = true
        look.batch.delete(look)
        looks.add(look)
        invalidate()
      },
      dropped() {
        if (record.pending === look) record.pending = null
        release(look)
        // The others may have waited only for this one.
        invalidate()
      },
    })
    return look
  }
  const askEach = (wanted: readonly WantedLook[], draw: AskingDraw, asking: Asking) => {
    for (const look of wanted) if (look.record.drawn?.key !== look.key) ask(look, draw, asking)
  }
  // A bundle replays what it recorded until its version moves, so an object
  // in one that changes look, even to a look already built, records it
  // again. Switched back to an environment whose looks were built, a bundle
  // kept drawing the environment before.
  const drawsNewLook = (object: Drawable, record: HeldObject) => {
    release(record.drawn)
    record.drawn = record.pending
    record.pending = null
    record.bundle ??= bundleOf(object)
  }
  return {
    /** Ask for a look for each object that does not draw the one it wants. */
    askForChanged(wanted: readonly WantedLook[], draw: AskingDraw): void {
      const asking = { shownSignature: draw.signature, batch: new Set<Look>(), hurries: false }
      askEach(wanted, draw, asking)
    },
    /** Ask for the looks a new state of the scene needs, here and for the objects another camera draws. */
    askForScene(wanted: readonly WantedLook[], draw: AskingDraw, shown: ShownScene, drawnElsewhere: readonly HeldObject[]): SceneAsked {
      const asking = { shownSignature: shown.signature, batch: new Set<Look>(), hurries: true }
      const isOnScreen = ({ object, record }: WantedLook) => standIn(object, record, shown.signature) !== NOTHING
      const arriving = wanted.filter((look) => !isOnScreen(look))
      let isMissing = false
      for (const look of wanted) {
        if (isOnScreen(look) && look.record.drawn?.key !== look.key && !isReady(ask(look, draw, asking))) isMissing = true
      }
      if (!drawnElsewhere.every((record) => isReadyFor(record, draw.signature))) {
        // The other camera may find every look built, and then nothing else asks for this one's next draw.
        invalidate()
        isMissing = true
      }
      const buildsForShown = shown.isBuildable && (shown.awaitsPresenter || arriving.some(({ record }) => record.pending?.signature === shown.signature))
      const keepsShown = isMissing || buildsForShown
      if (!keepsShown || !shown.isBuildable) {
        askEach(arriving, draw, asking)
        return { keepsShown, leavesBlank: arriving.length > 0 }
      }
      const isForNew = ({ record }: WantedLook) => shown.isLeaving && record.pending?.signature !== shown.signature
      const forNew = arriving.filter(isForNew)
      askEach(forNew, draw, asking)
      for (const { object, record } of arriving.filter((look) => !isForNew(look))) {
        const look = { object, record, key: pipelineKey(object, object.material, shown.signature, record.presenter) }
        if (!isReady(ask(look, { ...draw, signature: shown.signature }, { ...asking, batch: new Set() }))) continue
        drawsNewLook(object, record)
        record.waitingSince = null
        // It has yet to ask for its look for the new state.
        invalidate()
      }
      return { keepsShown, leavesBlank: forNew.length > 0 }
    },
    /** Whether the object draws as it is now; otherwise what it draws instead. */
    consult(object: Drawable, record: HeldObject, key: string, signature: string, now: number): THREE.Material | null {
      if (record.drawn?.key === key) {
        // A light switched back and forth would otherwise start the other
        // look's builds over each time, and never show it.
        const isForgotten = now - record.pendingAsked >= UNSEEN_MS
        if (isForgotten) {
          release(record.pending)
          record.pending = null
        }
        return null
      }
      const { pending } = record
      if (!pending || !isReady(pending)) return standIn(object, record, signature)
      drawsNewLook(object, record)
      if (pending.key !== key) {
        invalidate()
        return standIn(object, record, signature)
      }
      // A look that was there already ends no wait: switched back to it again
      // and again, the object would never show the look in between.
      if (!pending.isReused) record.waitingSince = null
      return null
    },
  }
}
