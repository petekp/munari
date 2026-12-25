// Retain — a reference count over a Map or WeakMap, for holders that each release once.

interface HolderCounts<K> {
  get(key: K): number | undefined
  set(key: K, count: number): void
  delete(key: K): void
}

export /** Count one holder of `key`; the returned release drops it once, however often it is called. */
function retain<K>(counts: HolderCounts<K>, key: K, onRelease?: () => void): () => void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = counts.get(key) ?? 0
    if (count <= 1) counts.delete(key)
    else counts.set(key, count - 1)
    onRelease?.()
  }
}
