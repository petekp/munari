// Profile cost — the main-thread time and the sampled allocation a CDP
// profile attributes to named functions.
//
// The law: a sample counts once when any frame on its stack is named, however
// deep the named frames nest, and a sample lasts until the next one (the last
// until the profile ends). Allocation counts every byte allocated under the
// first named frame on each path. The fault it guards against: placeholderCopy
// calls snapshotPageContent, so summing each name's own total time counts the
// same work twice.
//
// run.mjs records the profiles; this module only reads them.

export interface CpuProfileNode {
  readonly id: number
  readonly callFrame: { readonly functionName: string }
  readonly children?: readonly number[]
}

export interface CpuProfile {
  readonly nodes: readonly CpuProfileNode[]
  readonly startTime: number
  readonly endTime: number
  readonly samples?: readonly number[]
  readonly timeDeltas?: readonly number[]
}

export interface HeapProfileNode {
  readonly callFrame: { readonly functionName: string }
  readonly selfSize: number
  readonly children: readonly HeapProfileNode[]
}

const IDLE = '(idle)'

/** Milliseconds of samples whose stack holds a frame `named` accepts. */
export function timeUnder(profile: CpuProfile, named: (name: string) => boolean): number {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]))
  const parent = new Map<number, number>()
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)
  const inside = new Map<number, boolean>()
  const isInside = (id: number): boolean => {
    const known = inside.get(id)
    if (known !== undefined) return known
    const node = byId.get(id)
    const up = parent.get(id)
    const result = node !== undefined && (named(node.callFrame.functionName) || (up !== undefined && isInside(up)))
    inside.set(id, result)
    return result
  }
  return sampledTime(profile, isInside)
}

/** Milliseconds of samples the main thread spent on anything but idling. */
export function busyTime(profile: CpuProfile): number {
  const idle = new Set(profile.nodes.filter((node) => node.callFrame.functionName === IDLE).map((node) => node.id))
  return sampledTime(profile, (id) => !idle.has(id))
}

function sampledTime(profile: CpuProfile, counts: (id: number) => boolean): number {
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  let at = profile.startTime
  const times = samples.map((_, index) => (at += deltas[index] ?? 0))
  let microseconds = 0
  for (const [index, id] of samples.entries()) {
    const start = times[index] ?? profile.endTime
    const end = times[index + 1] ?? profile.endTime
    if (counts(id)) microseconds += Math.max(0, end - start)
  }
  return microseconds / 1000
}

/** Bytes allocated under the first frame on each path that `named` accepts. */
export function bytesUnder(head: HeapProfileNode, named: (name: string) => boolean): number {
  const subtree = (node: HeapProfileNode): number => node.selfSize + node.children.reduce((sum, child) => sum + subtree(child), 0)
  const walk = (node: HeapProfileNode): number => named(node.callFrame.functionName) ? subtree(node) : node.children.reduce((sum, child) => sum + walk(child), 0)
  return walk(head)
}
