// Lazy module hook — a lazy module (lazyModule.ts) as React state.
//
// The law: a component asks for the module once it needs it, and renders again
// when the load settles. The server renders with no module.
//
// Ownership: lazyModule.ts owns the load; this hook only subscribes to it.

import { useEffect, useSyncExternalStore } from 'react'
import type { LazyModule, LazyModuleState } from './lazyModule'

const noWake = () => {}

/** The module's state, without asking for it. */
export function useLazyModuleState<M>(module: LazyModule<M>): LazyModuleState<M> {
  return useSyncExternalStore(module.subscribe, module.state, () => null)
}

/** The module's state, asking for it while `needed`; null when it is not. */
export function useLazyModule<M>(module: LazyModule<M>, needed = true): LazyModuleState<M> {
  useEffect(() => {
    if (needed) module(noWake)
  }, [module, needed])
  const state = useLazyModuleState(module)
  return needed ? state : null
}
