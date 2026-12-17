// Environment claims — which baked environment a scene shows when several
// components each bake one for it.
//
// The law: a claim's texture is assigned as soon as doing so cannot replace
// content that has been drawn. A claim made before the canvas drew any
// object, on a scene showing nothing or an unbaked claim, is assigned at
// once, so materials build once against the texture they keep. Assigning it
// later rebuilt every Knobs material: 15 node builds became 80
// (knobsEnvironmentBake.ts, m2, 2026-11-26). Any other claim is assigned
// after its first bake, so no frame swaps drawn content for an empty atlas.
// A released claim that is showing stays until the claim replacing it, the
// newest one neither released nor failed, can show as much: a bake, or, in
// place of an unbaked claim, an assigned one. So swapping one environment
// component for another in one commit never shows the scene's original
// value between them, and an older sibling that was covered, and so never
// baked, does not show its empty atlas once the newer one unmounts.
//
// Ownership: the registry, one per scene, kept outside React's effects
// with the value the scene had before its first claim. Each claim's owner
// bakes and says when; the registry assigns `scene.environment` and calls
// `free` once a released claim stops showing.

import type * as THREE from 'three'

export interface EnvironmentClaim {
  /** A newer claim is showing, or will replace the released one showing, so this one need not bake. */
  readonly covered: boolean
  /** The scene shows a bake of this claim or of a newer one. */
  readonly showsBake: boolean
  /** The first bake, or a later one, was submitted. */
  baked(): void
  /** The first bake failed: show the newest baked claim, or the original value. */
  failed(): void
  release(): void
}

export interface ClaimRequest {
  readonly texture: THREE.Texture
  /** No object of the scene has been drawn and the source is drawable. */
  readonly beforeAnyDraw: boolean
  /** Called when `covered` changes. */
  readonly onCoverChange: () => void
  /** Called once, when the released claim stops showing. */
  readonly free: () => void
}

interface ClaimState {
  readonly request: ClaimRequest
  hasBaked: boolean
  hasFailed: boolean
  released: boolean
  assignedBeforeBake: boolean
  covered: boolean
}

interface Registry {
  readonly scene: THREE.Scene
  readonly original: THREE.Texture | null
  readonly claims: ClaimState[]
  showing: ClaimState | null
}

const registries = new WeakMap<THREE.Scene, Registry>()

/** The newest claim that may still show: neither failed nor released. */
function replacement(registry: Registry): ClaimState | null {
  for (let index = registry.claims.length - 1; index >= 0; index--) {
    const claim = registry.claims[index]
    if (claim && !claim.hasFailed && !claim.released) return claim
  }
  return null
}

function choose(registry: Registry): ClaimState | null {
  const { showing } = registry
  const next = replacement(registry)
  const nextShowsAsMuch = next !== null && (next.hasBaked || (!showing?.hasBaked && next.assignedBeforeBake))
  if (showing?.released && next && !nextShowsAsMuch) return showing
  for (let index = registry.claims.length - 1; index >= 0; index--) {
    const claim = registry.claims[index]
    if (!claim || claim.released) continue
    if (claim.hasBaked || (claim.assignedBeforeBake && !claim.hasFailed)) return claim
  }
  return null
}

function settle(registry: Registry): void {
  const { scene, claims } = registry
  const show = choose(registry)
  registry.showing = show
  scene.environment = show ? show.request.texture : registry.original
  for (const claim of [...claims]) {
    if (!claim.released || claim === show) continue
    claims.splice(claims.indexOf(claim), 1)
    claim.request.free()
  }
  if (claims.length === 0) {
    registries.delete(scene)
    return
  }
  // A released claim kept on screen covers nothing: the claim replacing it bakes.
  const next = show?.released ? replacement(registry) : show
  const coveredBelow = next ? claims.indexOf(next) : -1
  const changed = claims.filter((claim, index) => claim.covered !== index < coveredBelow)
  for (const claim of changed) claim.covered = !claim.covered
  // After the state is whole: an owner may bake from here and settle again.
  for (const claim of changed) claim.request.onCoverChange()
}

/** Claim `scene.environment` for a baked texture. */
export function claimEnvironment(scene: THREE.Scene, request: ClaimRequest): EnvironmentClaim {
  let registry = registries.get(scene)
  if (!registry) {
    registry = { scene, original: scene.environment, claims: [], showing: null }
    registries.set(scene, registry)
  }
  const { showing } = registry
  const showsNothingDrawn = showing === null ? scene.environment === null : !showing.hasBaked
  const claim: ClaimState = { request, hasBaked: false, hasFailed: false, released: false, assignedBeforeBake: request.beforeAnyDraw && showsNothingDrawn, covered: false }
  registry.claims.push(claim)
  const owner = registry
  settle(owner)
  return {
    get covered() {
      return claim.covered
    },
    get showsBake() {
      const shown = owner.showing
      return shown !== null && shown.hasBaked && owner.claims.indexOf(shown) >= owner.claims.indexOf(claim)
    },
    baked() {
      if (claim.released || claim.hasBaked) return
      claim.hasBaked = true
      settle(owner)
    },
    failed() {
      if (claim.released || claim.hasBaked) return
      claim.hasFailed = true
      claim.assignedBeforeBake = false
      settle(owner)
    },
    release() {
      if (claim.released) return
      claim.released = true
      settle(owner)
    },
  }
}
