// Flight slots — the board and the GPU card share one target per card ID.
// React must keep the same ref when a card moves to another column.

import { useCallback, useMemo, type RefObject } from 'react'
import { createPageTarget, type PageTarget } from '@petepetrash/munari/gpu'

export function useFlightSlots(slots: RefObject<Map<string, HTMLLIElement>>) {
  const cardTargets = useMemo(() => new Map<string, PageTarget>(), [])
  const slotRefCallbacks = useMemo(() => new Map<string, (el: HTMLLIElement | null) => void>(), [])
  const cardTarget = useCallback(
    (id: string) => {
      let target = cardTargets.get(id)
      if (!target) {
        target = createPageTarget()
        cardTargets.set(id, target)
      }
      return target
    },
    [cardTargets],
  )
  const slotRef = useCallback(
    (id: string) => {
      let cb = slotRefCallbacks.get(id)
      if (!cb) {
        const target = cardTarget(id)
        cb = (el: HTMLLIElement | null) => {
          if (el) slots.current.set(id, el)
          else slots.current.delete(id)
          target.ref(el)
        }
        slotRefCallbacks.set(id, cb)
      }
      return cb
    },
    [slotRefCallbacks, cardTarget, slots],
  )
  const slotRect = useCallback((id: string) => {
    const el = slots.current.get(id)
    return el ? el.getBoundingClientRect() : null
  }, [slots])

  return { slotRef, slotRect, cardTarget }
}
