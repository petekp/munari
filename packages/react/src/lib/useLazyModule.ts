// Lazy module hook — a lazy module (lazyModule.ts) as React state.
//
// The law: a component asks for the module for as long as it needs it, again
// after each failure, and renders again when the state changes. The server
// renders with no module.
//
// Ownership: lazyModule.ts owns the load; this hook only subscribes to it.

import { useEffect, useSyncExternalStore } from 'react'
import { keepLoading, type LazyModule, type LazyModuleState } from './lazyModule'

/** The module's state, without asking for it. */
export function useLazyModuleState<M>(module: LazyModule<M>): LazyModuleState<M> {
  return useSyncExternalStore(module.subscribe, module.state, () => null)
}

/** The module's state, asking for it while `needed`; null when it is not. */
export function useLazyModule<M>(module: LazyModule<M>, needed = true): LazyModuleState<M> {
  useEffect(() => (needed ? keepLoading(module) : undefined), [module, needed])
  const state = useLazyModuleState(module)
  return needed ? state : null
}
