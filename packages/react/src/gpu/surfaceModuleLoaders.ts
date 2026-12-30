// Lazy Surface modules — the finish and shadow shader modules, loaded on first use.
//
// The law: finish shading (`./finishLookup`) and the cast shadow
// (`./surfaceShadow`) load with a dynamic `import()` when the first Surface
// that needs one mounts, so pages without them pay no shader weight
// (`decisions.md #79`). A Surface whose shadow module is unavailable casts no
// scene shadow, so its lift waits for none.
//
// Ownership: the kernel's `lazyModule.ts` owns each load; `Surface.tsx` asks for a
// module through `useFinishModule` and `useSceneShadow`, and
// `surfacePrewarmBuild.ts` asks for a card that has not lifted.

import { lazyModule, type LazyModuleState } from '@munari/core'
import { useLazyModule } from '../lib/useLazyModule'
import type { SurfaceProps } from './surfaceDom'

export type FinishModule = typeof import('./finishLookup')
export type ShadowModule = typeof import('./surfaceShadow')

export const finishModule = lazyModule<FinishModule>(() => import('./finishLookup'), 'the finish code could not load, so Surfaces with a finish keep their page look.')
export const shadowModule = lazyModule<ShadowModule>(() => import('./surfaceShadow'), 'the shadow code could not load, so Surfaces cast no shadow in the scene.')

export function useFinishModule(needed: boolean): LazyModuleState<FinishModule> {
  return useLazyModule(finishModule, needed)
}

// A Surface drawn nowhere in the scene casts no shadow and loads no shadow module.
export function useSceneShadow(
  shadow: SurfaceProps['shadow'], drawInScene: boolean,
): readonly [SurfaceProps['shadow'], ShadowModule | null] {
  const sceneShadow = drawInScene ? shadow : undefined
  const mod = useLazyModule(shadowModule, Boolean(sceneShadow))
  return mod === 'unavailable' ? [undefined, null] : [sceneShadow, mod]
}
