// Shard plan — which recordings each of n CI shards records.
//
// The law: recordings go longest first, each to the shard with the least
// recording time so far, using the seconds each took on a hosted runner
// (hostedSeconds.json). A recording with no measured time costs the median
// measured time. Equal choices fall to the earlier recording and the lower
// shard, so every shard computes the same plan.
//
// The fault: dealing every nth recording put postcard's snapDOM recording at
// device scale 2 (903 and 911 s) beside other long recordings in shard 10,
// whose gate step took 19.3 and 19.4 of its 20 minutes while the other nine
// took 5.1 to 16.0 (runs 48687372149 and 48691058860, 2026-12-10).
//
// run.mjs lists the recordings and records its own shard; this module
// assigns them and reads HANDOFF_FIDELITY_SHARD.

import { readFileSync } from 'node:fs'
import path from 'node:path'

export interface ShardPlan {
  readonly recordings: readonly string[]
  readonly seconds: number
}

export function planShards(recordings: readonly string[], measured: Readonly<Record<string, number>>, count: number): readonly ShardPlan[] {
  if (!Number.isInteger(count) || count < 1) throw new Error(`A shard plan needs a positive whole number of shards; got ${count}`)
  const known = [...Object.values(measured)].sort((a, b) => a - b)
  if (known.length === 0) throw new Error('A shard plan needs at least one measured recording time')
  const median = known[Math.floor(known.length / 2)] ?? 0
  const cost = (name: string) => (Object.hasOwn(measured, name) ? (measured[name] ?? median) : median)
  const order = recordings.map((name, index) => ({ name, index, seconds: cost(name) })).sort((a, b) => b.seconds - a.seconds || a.index - b.index)
  const shards: { recordings: string[]; seconds: number }[] = Array.from({ length: count }, () => ({ recordings: [], seconds: 0 }))
  for (const recording of order) {
    let lightest = 0
    for (const [index, shard] of shards.entries()) if (shard.seconds < (shards[lightest]?.seconds ?? 0)) lightest = index
    const target = shards[lightest]
    if (!target) throw new Error(`Shard ${lightest} is missing from a plan of ${count}`)
    target.recordings.push(recording.name)
    target.seconds += recording.seconds
  }
  return shards
}

export function planShard(spec: string | null, recordings: readonly string[]): ShardPlan | null {
  if (spec === null) return null
  const match = /^(\d+)\/(\d+)$/.exec(spec)
  const index = Number(match?.[1]) - 1
  const count = Number(match?.[2])
  if (!match || index < 0 || index >= count) throw new Error(`HANDOFF_FIDELITY_SHARD must be k/n with 1 <= k <= n; got ${spec}`)
  const table: { seconds: Record<string, number> } = JSON.parse(readFileSync(path.join(import.meta.dirname, 'hostedSeconds.json'), 'utf8'))
  const plan = planShards(recordings, table.seconds, count)[index]
  if (!plan) throw new Error(`Shard ${spec} is missing from its plan`)
  console.log(`[handoff-fidelity] shard ${index + 1} of ${count}: ${plan.recordings.length} recordings, ${Math.round(plan.seconds / 60)} min expected on a hosted runner`)
  return plan
}
