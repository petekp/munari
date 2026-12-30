import { describe, expect, it } from 'vitest'
import { PERFORATION_SLACK_PX, foldPoint, solveFold, type Fold } from './tearPlannerFoldLaw'
import { GRAB_RADIUS, createSheetMotion } from './tearPlannerMotion'
import { COMPACT_SHEET, FULL_SHEET, SHORT_SHEET, wideSheet } from './TearPlannerPage'

const { width: SHEET_WIDTH, height: SHEET_HEIGHT } = FULL_SHEET

function settleAfterLift(stepS: number) {
  const sheet = createSheetMotion(600, 800)
  sheet.grabAt(598, 798)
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

  it.each([
    ['a phone', COMPACT_SHEET, 390, 594],
    ['a short phone', SHORT_SHEET, 375, 460],
    ['a sideways phone', wideSheet(844, 295), 844, 295],
  ])('a pull that stays on the screen of %s tears the page off, from straight left to steeply up', (_name, size, stageWidth, stageHeight) => {
    const stepS = 1 / 60
    const press = { x: size.width - 40, y: size.height - 40 }
    const edgeOfScreen = 24
    const boardAndBinding = 44
    const room = { left: (stageWidth - size.width) / 2 + press.x - edgeOfScreen, up: press.y + boardAndBinding }
    const stuck: string[] = []
    for (let degrees = 0; degrees <= 70; degrees += 10) {
      const angle = (degrees * Math.PI) / 180
      const reach = Math.min(room.left / Math.max(Math.cos(angle), 1e-6), room.up / Math.max(Math.sin(angle), 1e-6))
      const sheet = createSheetMotion(size.width, size.height)
      sheet.state.view = { cx: size.width / 2, cy: size.height / 2, distance: stageHeight / 2 / Math.tan(Math.PI / 12) }
      let time = 0
      sheet.grabAt(press.x, press.y)
      while (time < 1 && sheet.state.mode === 'drag') {
        const pull = Math.min(reach, time * 720)
        sheet.moveHand(press.x - pull * Math.cos(angle), press.y - pull * Math.sin(angle))
        sheet.advance((time += stepS), stepS)
      }
      if (sheet.state.mode !== 'fall') stuck.push(`${degrees}° in ${Math.round(reach)} px`)
    }
    expect(stuck).toEqual([])
  })

  it('a page let go early slows down onto the pad and stays there', () => {
    const stepS = 1 / 60
    const sheet = createSheetMotion(COMPACT_SHEET.width, COMPACT_SHEET.height)
    const corner = { ...sheet.state.shown }
    const drawnCorner = () => foldPoint(corner.x, corner.y, sheet.state.fold)
    let time = 0
    sheet.grabAt(corner.x, corner.y)
    sheet.moveHand(corner.x - 90, corner.y - 90)
    while (time < 0.5) sheet.advance((time += stepS), stepS)
    sheet.release()
    let before = drawnCorner()
    let fastest = 0
    let landing = 0
    let lifts = 0
    while (time < 3 && sheet.state.mode !== 'rest') {
      sheet.advance((time += stepS), stepS)
      const now = drawnCorner()
      const step = Math.hypot(now.x - before.x, now.y - before.y, (now.z ?? 0) - (before.z ?? 0))
      const landed = sheet.state.fold === null && (before.z ?? 0) > 0
      if (landed) landing = step
      if ((before.z ?? 0) === 0 && (now.z ?? 0) > 0) lifts++
      fastest = Math.max(fastest, step)
      before = now
    }
    expect(sheet.state.mode).toBe('rest')
    expect(lifts).toBe(0)
    expect(landing).toBeLessThan(fastest / 4)
  })

  it('a flick released before the sheet catches up still tears it off', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.grabAt(SHEET_WIDTH - 2, SHEET_HEIGHT - 2)
    sheet.moveHand(-SHEET_WIDTH * 0.5, -SHEET_HEIGHT * 0.2)
    sheet.advance((time += stepS), stepS)
    sheet.release()
    let fell = false
    while (time < 1.5 && !fell) {
      sheet.advance((time += stepS), stepS)
      fell = sheet.state.mode === 'fall'
    }
    expect(fell).toBe(true)
  })

  it('a hand released short of the perforation lets the sheet spring back untorn', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.grabAt(SHEET_WIDTH - 2, SHEET_HEIGHT - 2)
    sheet.moveHand(SHEET_WIDTH - 120, SHEET_HEIGHT - 160)
    sheet.advance((time += stepS), stepS)
    sheet.release()
    while (time < 3 && sheet.state.mode !== 'rest') sheet.advance((time += stepS), stepS)
    expect(sheet.state.mode).toBe('rest')
    expect(sheet.state.tearFront).toBe(SHEET_WIDTH)
  })

  it.each([
    ['below', 0, 30],
    ['to the right of', 30, 0],
  ])('a hand pulled %s the corner tears nothing', (_where, dx, dy) => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.grabAt(SHEET_WIDTH - 2, SHEET_HEIGHT - 2)
    sheet.moveHand(SHEET_WIDTH - 2 + dx, SHEET_HEIGHT - 2 + dy)
    while (time < 0.5) sheet.advance((time += stepS), stepS)
    expect(sheet.state.tearFront).toBe(SHEET_WIDTH)
    expect(sheet.state.mode).toBe('drag')
  })

  it('a pull shorter than the perforation slack tears nothing, from any press point in the grab zone in any direction', () => {
    const rim = GRAB_RADIUS - 2
    const presses = [
      [SHEET_WIDTH - 2, SHEET_HEIGHT - 2],
      [SHEET_WIDTH - 50, SHEET_HEIGHT - 50],
      [SHEET_WIDTH - rim, SHEET_HEIGHT - 1],
      [SHEET_WIDTH - 1, SHEET_HEIGHT - rim],
    ] as const
    const torn: string[] = []
    for (const [gx, gy] of presses) {
      for (let degrees = 0; degrees < 360; degrees += 5) {
        for (const pull of [1, 8, 16, PERFORATION_SLACK_PX - 1]) {
          const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
          const stepS = 1 / 60
          let time = 0
          const angle = (degrees * Math.PI) / 180
          sheet.grabAt(gx, gy)
          sheet.moveHand(gx + pull * Math.cos(angle), gy + pull * Math.sin(angle))
          while (time < 0.3) sheet.advance((time += stepS), stepS)
          if (sheet.state.tearFront < SHEET_WIDTH) torn.push(`${gx},${gy} ${degrees}° ${pull}px`)
        }
      }
    }
    expect(torn).toEqual([])
  })

  it('a press away from a lifted corner holds the corner where it is drawn, so pressing tears nothing', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.hover(true)
    while (time < 0.5) sheet.advance((time += stepS), stepS)
    const lifted = { ...sheet.state.shown }
    sheet.grabAt(SHEET_WIDTH - GRAB_RADIUS + 4, SHEET_HEIGHT - 4)
    while (time < 1) sheet.advance((time += stepS), stepS)
    expect(sheet.state.tearFront).toBe(SHEET_WIDTH)
    expect(Math.hypot(sheet.state.shown.x - lifted.x, sheet.state.shown.y - lifted.y)).toBeLessThan(0.5)
  })

  it('the sheet moves no more than the crease turns as the hand circles the corner', () => {
    const corner = { x: SHEET_WIDTH - 2, y: SHEET_HEIGHT - 2 }
    const paper: [number, number][] = []
    for (let x = 0; x <= SHEET_WIDTH; x += 12) for (let y = 0; y <= SHEET_HEIGHT; y += 12) paper.push([x, y])
    const farthestMove = (a: Fold | null, b: Fold | null) => {
      let farthest = 0
      for (const [x, y] of paper) {
        const p = foldPoint(x, y, a)
        const q = foldPoint(x, y, b)
        farthest = Math.max(farthest, Math.hypot(p.x - q.x, p.y - q.y, (p.z ?? 0) - (q.z ?? 0)))
      }
      return farthest
    }
    const stepDegrees = 0.5
    const diagonalTurnPx = Math.hypot(SHEET_WIDTH, SHEET_HEIGHT) * ((stepDegrees * Math.PI) / 180)
    const allowedPx = 2 * diagonalTurnPx
    const jumps: string[] = []
    for (const tearFront of [SHEET_WIDTH, SHEET_WIDTH / 2]) {
      for (const pull of [4, 12, 25, 60, 150]) {
        let before: Fold | null = null
        for (let degrees = 0; degrees <= 360; degrees += stepDegrees) {
          const angle = (degrees * Math.PI) / 180
          const hand = { x: corner.x + pull * Math.cos(angle), y: corner.y + pull * Math.sin(angle) }
          const { fold } = solveFold(corner.x, corner.y, hand.x, hand.y, tearFront, { width: SHEET_WIDTH, height: SHEET_HEIGHT }, false)
          if (degrees > 0) {
            const moved = farthestMove(before, fold)
            if (moved > allowedPx) jumps.push(`front ${tearFront} pull ${pull} at ${degrees}°: ${moved.toFixed(0)} px`)
          }
          before = fold
        }
      }
    }
    expect(jumps).toEqual([])
  })

  it('a corner lifted under a still pointer stops asking for frames', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.hover(true)
    let moving = true
    while (time < 2 && moving) moving = sheet.advance((time += stepS), stepS)
    expect(moving).toBe(false)
    expect(sheet.state.mode).toBe('hover')
    expect(sheet.advance(time, stepS)).toBe(false)
  })

  it('a release that would tear no further springs back at once', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.grabAt(SHEET_WIDTH - 2, SHEET_HEIGHT - 2)
    sheet.moveHand(SHEET_WIDTH - 40, SHEET_HEIGHT - 60)
    sheet.advance((time += stepS), stepS)
    sheet.release()
    expect(sheet.state.mode).toBe('settle')
  })

  it('a drag cancelled mid-flick tears nothing more', () => {
    const sheet = createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT)
    const stepS = 1 / 60
    let time = 0
    sheet.grabAt(SHEET_WIDTH - 2, SHEET_HEIGHT - 2)
    sheet.moveHand(-0.5 * SHEET_WIDTH, -0.2 * SHEET_HEIGHT)
    sheet.advance((time += stepS), stepS)
    const front = sheet.state.tearFront
    sheet.cancel()
    while (time < 1.5 && sheet.state.mode !== 'rest') sheet.advance((time += stepS), stepS)
    expect(sheet.state.mode).toBe('rest')
    expect(sheet.state.tearFront).toBe(front)
  })
})
