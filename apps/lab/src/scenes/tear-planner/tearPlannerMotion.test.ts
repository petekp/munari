import { describe, expect, it } from 'vitest'
import { createSheetMotion } from './tearPlannerMotion'

function settleAfterLift(stepS: number) {
  const sheet = createSheetMotion(600, 800)
  sheet.grabAt(598, 798, 598, 798)
  let time = 0
  const advance = () => sheet.advance((time += stepS), stepS)
  sheet.moveHand(540, 740)
  while (time < 0.4) advance()
  sheet.release()
  const released = time
  let farthest = 0
  while (sheet.state.mode !== 'rest' && time - released < 3) {
    advance()
    farthest = Math.max(farthest, Math.hypot(sheet.state.shown.x - 598, sheet.state.shown.y - 798))
  }
  return { mode: sheet.state.mode, settleS: time - released, farthest }
}

describe('tear planner sheet motion', () => {
  it.each([1 / 120, 1 / 60, 0.1])('a released corner springs back to rest at a %f s frame step', (stepS) => {
    const fine = settleAfterLift(1 / 240)
    const run = settleAfterLift(stepS)
    expect(run.mode).toBe('rest')
    expect(run.settleS).toBeLessThan(fine.settleS + 0.3)
    expect(run.farthest).toBeLessThanOrEqual(fine.farthest + 1)
  })
})
