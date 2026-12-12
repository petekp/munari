// Page canvas host — the host a Surface outside any canvas registers with,
// for both bindings.
//
// The law: the result is resolved once per id, so a duplicate canvas that
// appears later does not move a Surface off a healthy renderer. A Surface
// that names no canvas binds to the only mounted canvas, whichever order the
// two mount in: while its host has no canvas, each canvas mount resolves it
// again. Resolved only at render, one that mounted before a canvas with an
// id waited on the unnamed host for good (Gallery, 2026-12-12).

import { useEffect, useMemo, useState } from 'react'
import type { CanvasHostRegistry, NamedCanvasHost } from './canvasHostRegistry'

/** The host `id` resolves to in `hosts`, or null for the ambiguity fault or while `enabled` is false. */
export function usePageCanvasHost<H extends NamedCanvasHost>(hosts: CanvasHostRegistry<H>, id: string | undefined, enabled: boolean): H | null {
  const resolved = useMemo(() => (enabled ? hosts.resolve(id) : null), [hosts, id, enabled])
  const [rebound, setRebound] = useState<{ readonly from: H; readonly to: H | null } | null>(null)
  const host = rebound && rebound.from === resolved ? rebound.to : resolved
  const namesNoCanvas = !id
  useEffect(() => {
    if (!host || !resolved || !namesNoCanvas) return
    return hosts.rebindOnMount(host, () => setRebound({ from: resolved, to: hosts.resolve(id) }))
  }, [hosts, host, resolved, namesNoCanvas, id])
  return host
}
