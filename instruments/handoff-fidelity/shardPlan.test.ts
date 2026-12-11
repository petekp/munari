import { describe, expect, it } from 'vitest'
import { planShards } from './shardPlan.ts'

describe('planShards', () => {
  it('assigns every recording to exactly one shard', () => {
    const recordings = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    const plan = planShards(recordings, { a: 5, b: 1, c: 9, d: 3, e: 3, f: 7, g: 2 }, 3)
    expect([...plan.flatMap((shard) => shard.recordings)].sort()).toEqual(recordings)
  })

  it('keeps the longest recordings apart instead of dealing them in turn', () => {
    const plan = planShards(['long', 'short-1', 'long-2', 'short-2'], { long: 900, 'long-2': 600, 'short-1': 60, 'short-2': 60 }, 2)
    expect(plan.map((shard) => shard.seconds)).toEqual([900, 720])
    expect(plan[0]?.recordings).toEqual(['long'])
  })

  it('costs an unmeasured recording the median measured time', () => {
    const plan = planShards(['new', 'a', 'b', 'c'], { a: 10, b: 20, c: 300 }, 1)
    expect(plan[0]?.seconds).toBe(350)
  })

  it('gives every shard the same plan from the same input', () => {
    const recordings = ['x', 'y', 'z', 'w']
    const measured = { x: 4, y: 4, z: 4, w: 4 }
    expect(planShards(recordings, measured, 2)).toEqual(planShards([...recordings], { ...measured }, 2))
    expect(planShards(recordings, measured, 2).map((shard) => shard.recordings)).toEqual([['x', 'z'], ['y', 'w']])
  })
})
