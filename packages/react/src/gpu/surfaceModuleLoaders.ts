// Lazy finish module — the finish shader module, loaded on first use.
//
// The law: finish shading (`./finishLookup`) loads with a dynamic `import()`
// when the first Surface that needs it mounts, so pages without a finish pay
// no shader weight (`decisions.md #79`).
//
// Ownership: the kernel's `lazyModule.ts` owns the load; `Surface.tsx` asks for
// the module through `useFinishModule`, and `surfacePrewarmBuild.ts` asks for a
// card that has not lifted. Each effect's kind owns the loader of its own code.

import { lazyModule, type LazyModuleState } from '@munari/core'
import { useLazyModule } from '../lib/useLazyModule'

export type FinishModule = typeof import('./finishLookup')

export const finishModule = lazyModule<FinishModule>(() => import('./finishLookup'), 'the finish code could not load, so Surfaces with a finish keep their page look.')

export function useFinishModule(needed: boolean): LazyModuleState<FinishModule> {
  return useLazyModule(finishModule, needed)
}
