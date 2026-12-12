// Lazy Surface modules — the finish and shadow shader modules, loaded on first use.
//
// The law: finish shading (`./finishLookup`) and the cast shadow
// (`./surfaceShadow`) load with a dynamic `import()` when the first Surface
// that needs one mounts, so pages without them pay no shader weight
// (`decisions.md #79`).
//
// A load that fails publishes 'unavailable', and the next Surface that needs the
// module asks again. A Surface whose shadow module is unavailable casts no
// scene shadow, so its lift waits for none.
//
// Ownership: this module owns each load's state and listeners; `Surface.tsx`
// asks for a module through `useFinishModule` and `useShadowModule`.

import { useEffect, useSyncExternalStore } from 'react'
import type { SurfaceProps } from './surfaceDom'

export type FinishModule = typeof import('./finishLookup')

type FinishModuleState = FinishModule | 'unavailable' | null
let finishModule: FinishModuleState = null
let finishLoadPromise: Promise<void> | null = null
const finishListeners = new Set<() => void>()

function publishFinishModule(state: FinishModuleState): void {
  finishModule = state
  for (const listener of [...finishListeners]) listener()
}

function loadFinishModule(): void {
  if (finishModule === 'unavailable') publishFinishModule(null)
  finishLoadPromise ??= import('./finishLookup').then(
    (mod) => {
      publishFinishModule(mod)
    },
    (error) => {
      finishLoadPromise = null
      publishFinishModule('unavailable')
      if (process.env.NODE_ENV !== 'production') {
        console.error('[munari/gpu] failed to load finish shader module.', error)
      }
    },
  )
}

function subscribeFinishModule(listener: () => void): () => void {
  finishListeners.add(listener)
  return () => finishListeners.delete(listener)
}

export function useFinishModule(needed: boolean): FinishModuleState {
  useEffect(() => {
    if (needed && (!finishModule || finishModule === 'unavailable')) loadFinishModule()
  }, [needed])
  const mod = useSyncExternalStore(subscribeFinishModule, () => finishModule, () => null)
  return needed ? mod : null
}

export type ShadowModule = typeof import('./surfaceShadow')

type ShadowModuleState = ShadowModule | 'unavailable' | null
let shadowModule: ShadowModuleState = null
let shadowLoadPromise: Promise<void> | null = null
const shadowListeners = new Set<() => void>()

function publishShadowModule(state: ShadowModuleState): void {
  shadowModule = state
  for (const listener of [...shadowListeners]) listener()
}

function loadShadowModule(): void {
  if (shadowModule === 'unavailable') publishShadowModule(null)
  shadowLoadPromise ??= import('./surfaceShadow').then(
    (mod) => {
      publishShadowModule(mod)
    },
    (error) => {
      shadowLoadPromise = null
      publishShadowModule('unavailable')
      if (process.env.NODE_ENV !== 'production') {
        console.error('[munari/gpu] failed to load shadow module.', error)
      }
    },
  )
}

function subscribeShadowModule(listener: () => void): () => void {
  shadowListeners.add(listener)
  return () => shadowListeners.delete(listener)
}

export function useShadowModule(needed: boolean): ShadowModuleState {
  useEffect(() => {
    if (needed && (!shadowModule || shadowModule === 'unavailable')) loadShadowModule()
  }, [needed])
  const mod = useSyncExternalStore(subscribeShadowModule, () => shadowModule, () => null)
  return needed ? mod : null
}

// A Surface drawn nowhere in the scene casts no shadow and loads no shadow module.
export function useSceneShadow(
  shadow: SurfaceProps['shadow'], drawInScene: boolean,
): readonly [SurfaceProps['shadow'], ShadowModule | null] {
  const sceneShadow = drawInScene ? shadow : undefined
  const mod = useShadowModule(Boolean(sceneShadow))
  return mod === 'unavailable' ? [undefined, null] : [sceneShadow, mod]
}
