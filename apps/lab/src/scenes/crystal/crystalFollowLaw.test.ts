import { describe, expect, it } from 'vitest'
import { makePose, stepCrystal } from './crystalFollowLaw'
import { crystalTuning as tune } from './crystalTuning'

describe('the follower', () => {
  it('never lags the tip: the drawn point is the reported point', () => {

    const pose = makePose(100, 100)
    stepCrystal(pose, 500, 300, 1 / 60, tune)
    expect(pose.tipX).toBe(500)
    expect(pose.tipY).toBe(300)
    expect(pose.bodyX).toBeLessThan(500)
  })

  it('settles a 400px jump by the seventeenth frame without overshooting', () => {
    const pose = makePose(0, 0)
    let frames = 0
    for (; frames < 240; frames++) {
      stepCrystal(pose, 400, 0, 1 / 60, tune)
      if (Math.hypot(pose.tipX - pose.bodyX, pose.tipY - pose.bodyY) < 1) break
    }

    expect(frames).toBeLessThanOrEqual(16)
    expect(tune.followD).toBeGreaterThan(2 * Math.sqrt(tune.followK))
    expect(pose.bodyX).toBeLessThanOrEqual(400)
  })
})
