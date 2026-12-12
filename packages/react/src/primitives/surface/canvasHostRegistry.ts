// Canvas host registry — the document-scoped table, by name, that page-side
// Surfaces and canvases meet through, for both bindings.
//
// The law: registration is by NAME, never by React context. A Surface
// declared beside a canvas cannot see the canvas's context, so the only thing
// both sides can hold is a string. One unnamed canvas is the default; several
// canvases and a Surface that names none is a reported fault, because picking
// one silently renders the Surface in the wrong canvas. Two canvases under
// one id keep two private hosts: a host holds one canvas's renderer, frame
// loop and work claims, so a shared host lets either canvas overwrite or end
// the other's. A named host leaves the table once nothing registers with it
// and no canvas mounts it.
//
// The fault: /gpu kept one host per id in a module map for the life of the
// page. Two `<SurfaceCanvas id="x">` shared one host, and no unmounted
// named host was ever freed (review G5, 2026-12-11).
//
// A Surface that waits on a name no mounted canvas has never lifts, and
// nothing said so: Gravity's Surfaces waited on a canvas that was not there
// (#236, 2026-12-12). In development the table warns once per name when a
// registration waits on an unmounted name while another canvas is mounted. A
// Surface that registers before its own canvas mounts, with no other canvas
// mounted, is the normal order and stays quiet.
//
// Ownership: this module owns names, mounts, the duplicate-id and unmatched-id
// reports and resolution. Each binding's host says when it is idle, and calls `retain`
// when something registers with it and `retireWhenIdle` when something
// leaves.

export interface NamedCanvasHost {
  readonly id: string | undefined
}

export interface CanvasHostMount<H> {
  /**
   * The host this canvas owns. The first canvas for an id adopts the pending
   * host that page-side Surfaces reached before it mounted; every duplicate
   * keeps its own candidate, so neither renderer can overwrite the other.
   */
  readonly host: H
  release(): void
}

export interface CanvasHostRegistry<H extends NamedCanvasHost> {
  /** The pending host for `id`, created on first ask. */
  pending(id?: string): H
  /**
   * Mark `candidate` as backed by a live canvas.
   *
   * The duplicate-id fault waits a microtask before it believes the count. A
   * remount runs the new registration before the old cleanup (Strict Mode,
   * Fast Refresh, a changed key), which is momentarily indistinguishable from
   * two canvases and is over by the end of the commit.
   */
  mount(candidate: H): CanvasHostMount<H>
  mounted(): readonly H[]
  isMounted(host: H): boolean
  /** The host the table holds for `id`, if any; creates nothing. */
  named(id?: string): H | undefined
  /** The one mounted host for `id`, or the only mounted host when `id` is empty; otherwise null. */
  live(id?: string): H | null
  /**
   * The host a page-side declaration registers with: `live(id)`, or the
   * pending host while no canvas for it is mounted. Null is the ambiguity
   * fault, which the caller reports with its own name attached.
   */
  resolve(id?: string): H | null
  /** Something registered with `host`: keep it findable by name. */
  retain(host: H): void
  /** Something left `host`: drop it from the table a microtask later if it is then idle. */
  retireWhenIdle(host: H): void
  /** Test seam: forget every host. Never called by the library itself. */
  reset(): void
}

export interface CanvasHostRegistryOptions<H extends NamedCanvasHost> {
  create(id: string | undefined): H
  /** Nothing is registered with `host` and it holds no work. */
  idle(host: H): boolean
  /** Runs after a mount or a final release changes whether `host` is mounted. */
  mountChanged?(host: H, mounted: boolean): void
}

const keyOf = (id: string | undefined): string => id ?? ''

export function createCanvasHostRegistry<H extends NamedCanvasHost>(
  options: CanvasHostRegistryOptions<H>,
): CanvasHostRegistry<H> {
  const hosts = new Map<string, H>()
  // Counted, not a set membership. Strict Mode mounts, unmounts and mounts
  // again with the second registration ahead of the first cleanup, so a
  // boolean membership would drop a host that is still on screen.
  const mounts = new Map<H, number>()
  // Reported once per id while the duplicate stands, not once per canvas.
  const faulted = new Set<string>()
  // Reported once per id until a canvas mounts under it. Absent in production,
  // where the report is compiled out.
  const unmatched = process.env.NODE_ENV === 'production' ? undefined : new Set<string>()
  const retiring = new Set<H>()

  const mountedFor = (key: string) => Array.from(mounts.keys()).filter((host) => keyOf(host.id) === key)

  // Deferred a microtask, like the duplicate report, so canvases and
  // Surfaces committed together are all counted.
  const reportUnmatched = () => {
    if (process.env.NODE_ENV === 'production' || !unmatched) return
    queueMicrotask(() => {
      const live = registry.mounted()
      if (live.length === 0) return
      for (const [key, host] of hosts) {
        if (unmatched.has(key) || mounts.has(host) || mountedFor(key).length > 0 || options.idle(host)) continue
        unmatched.add(key)
        console.warn(unmatchedCanvasMessage(host.id, live.map((mounted) => mounted.id)))
      }
    })
  }

  const registry: CanvasHostRegistry<H> = {
    pending(id) {
      const key = keyOf(id)
      let host = hosts.get(key)
      if (!host) {
        host = options.create(id)
        hosts.set(key, host)
      }
      return host
    },
    mount(candidate) {
      const key = keyOf(candidate.id)
      const pending = hosts.get(key)
      const host = mountedFor(key).length === 0 && pending && !mounts.has(candidate) ? pending : candidate
      if (!hosts.has(key)) hosts.set(key, host)
      mounts.set(host, (mounts.get(host) ?? 0) + 1)
      options.mountChanged?.(host, true)
      if (process.env.NODE_ENV !== 'production') {
        unmatched?.delete(key)
        reportUnmatched()
      }
      if (mountedFor(key).length > 1 && !faulted.has(key)) {
        queueMicrotask(() => {
          if (mountedFor(key).length < 2 || faulted.has(key)) return
          faulted.add(key)
          console.error(duplicateCanvasMessage(host.id))
        })
      }
      let released = false
      return {
        host,
        release() {
          if (released) return
          released = true
          const remaining = (mounts.get(host) ?? 1) - 1
          if (remaining > 0) {
            mounts.set(host, remaining)
            return
          }
          mounts.delete(host)
          const remainingForId = mountedFor(key)
          if (remainingForId.length < 2) faulted.delete(key)
          options.mountChanged?.(host, false)
          // The name passes to a canvas still mounted under it, so the named
          // helpers (`requestGpuFrame`, `getCanvasViewport`, …) keep reaching
          // a live canvas after its duplicate unmounts.
          const [heir] = remainingForId
          if (heir && (!hosts.has(key) || hosts.get(key) === host)) hosts.set(key, heir)
          registry.retireWhenIdle(host)
        },
      }
    },
    mounted: () => Array.from(mounts.keys()),
    isMounted: (host) => mounts.has(host),
    named: (id) => hosts.get(keyOf(id)),
    live(id) {
      const candidates = id ? mountedFor(id) : registry.mounted()
      return candidates.length === 1 ? (candidates[0] ?? null) : null
    },
    resolve(id) {
      const candidates = id ? mountedFor(id) : registry.mounted()
      if (candidates.length === 0) return registry.pending(id)
      return candidates.length === 1 ? (candidates[0] ?? null) : null
    },
    retain(host) {
      const key = keyOf(host.id)
      if (key !== '' && !hosts.has(key)) hosts.set(key, host)
      if (process.env.NODE_ENV !== 'production' && mounts.size > 0 && !mounts.has(host) && !unmatched?.has(key)) reportUnmatched()
    },
    retireWhenIdle(host) {
      if (keyOf(host.id) === '' || retiring.has(host)) return
      retiring.add(host)
      queueMicrotask(() => {
        retiring.delete(host)
        const key = keyOf(host.id)
        if (hosts.get(key) !== host || mounts.has(host) || !options.idle(host)) return
        hosts.delete(key)
      })
    },
    reset() {
      hosts.clear()
      mounts.clear()
      faulted.clear()
      unmatched?.clear()
      retiring.clear()
    },
  }
  return registry
}

export function duplicateCanvasMessage(id: string | undefined): string {
  return (
    `[munari] two <SurfaceCanvas${id ? ` id="${id}"` : ''}> hosts are ` +
    'mounted under the same id. Each Canvas keeps its own renderer, but page-side ' +
    'Surfaces cannot choose between them. Give each Canvas its own id and name it ' +
    'from `<Surface canvasId="…">`.'
  )
}

export function unmatchedCanvasMessage(id: string | undefined, mountedIds: readonly (string | undefined)[]): string {
  const named = (canvasId: string | undefined) => (canvasId ? `<SurfaceCanvas id="${canvasId}">` : 'a <SurfaceCanvas> with no id')
  return (
    `[munari] a Surface is waiting for ${named(id)}, and none is mounted, so it stays on the page. ` +
    `Mounted: ${mountedIds.map(named).join(', ')}. Check the Surface's \`canvasId\` against the canvas's \`id\`.`
  )
}

export function ambiguousCanvasMessage(surfaceName?: string | null): string {
  return (
    `Surface${surfaceName ? ` "${surfaceName}"` : ''} found several <SurfaceCanvas> ` +
    'hosts and no way to choose. Give each canvas an `id` and name one with ' +
    '`<Surface canvasId="…">`.'
  )
}

export function conflictingCanvasMessage(canvasId: string, enclosingId: string | undefined): string {
  return `Surface canvasId="${canvasId}" conflicts with its enclosing <SurfaceCanvas${enclosingId ? ` id="${enclosingId}"` : ''}>. A scene declaration belongs to its enclosing canvas.`
}
