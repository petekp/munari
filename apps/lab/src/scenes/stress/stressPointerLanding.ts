// Stress pointer landing — presses each card in turn while every card lands,
// and compares what each card counted with what it was sent.
//
// The law: a press lost or doubled in any landing fails the check, and a
// landing that no press reached proves nothing. So the landing is asked for
// right before a press is sent. Asked for at any other moment, it fell between
// two presses in about 4 of 10 tries on CI, and 2 of 57 snapDOM runs met no
// press in five tries (2027-01-01).
//
// Limits: a click holds the button for no time, so a landing seldom falls
// inside one. gate:lifting-pointer holds a press across the landing.

import { checkFaults } from './stressFaults'
import type { StressContext, StressPointer } from './stressHarness'
import { allPresent, BUTTON_CENTER_Y, pointAt, SETTLE_FRAMES, SETTLE_LIMIT_MS, type Rig } from './stressPointerRig'

// Landings to try for one that a press reaches in time. Cards land about 20 ms
// after the request. A press reached one in the first landing 16 of 16 times on
// an M5 (2027-01-01).
const LANDING_TRIES = 5

interface LandingTry {
  readonly faults: readonly string[]
  readonly sent: number
  /** Presses that reached the page while their card was still landing. */
  readonly metLanding: number
  /** Cards that landed before a press was sent to them. */
  readonly notPressed: readonly string[]
}

export async function exerciseLanding(ctx: StressContext, pointer: StressPointer, rig: Rig, label: string, cardCount: number): Promise<void> {
  const name = `${label}: presses sent while the cards land count once each`
  let landings = 1
  let landing = await landWhilePressing(ctx, pointer, rig, cardCount)
  while (landing.faults.length === 0 && landing.metLanding === 0 && landings < LANDING_TRIES && !ctx.signal.aborted) {
    rig.setRequested(true)
    const inScene = await ctx.until(() => allPresent(rig, 'scene'), SETTLE_LIMIT_MS)
    if (!inScene) {
      ctx.check(name, false, `Surfaces never returned to the scene after landing ${landings}`)
      return
    }
    await ctx.frames(3)
    landings += 1
    landing = await landWhilePressing(ctx, pointer, rig, cardCount)
  }
  const wasTested = landing.metLanding > 0
  const missed = landing.notPressed.length > 0 ? `; landed before their turn to be pressed: ${landing.notPressed.join(', ')}` : ''
  ctx.note(`${label}: ${landing.metLanding} of ${landing.sent} presses met a landing card in landing ${landings} of at most ${LANDING_TRIES}${missed}`)
  const untested = wasTested || landing.faults.length > 0 ? [] : [`not tested: no press reached a card while it was landing, in ${landings} landings`]
  checkFaults(ctx, name, [...landing.faults, ...untested], `${landing.sent} presses sent, ${landing.metLanding} reached a card that was still landing, every card counted exactly what it was sent`)
}

/** Lands every card once while pressing them in turn. */
async function landWhilePressing(ctx: StressContext, pointer: StressPointer, rig: Rig, cardCount: number): Promise<LandingTry> {
  const pressesBefore = rig.records.map((record) => record.presses)
  const sent = Array.from({ length: cardCount }, () => 0)
  const pressedBeforeLanded = new Set<number>()
  let metLanding = 0
  let pressing = 0
  let mayLand = false
  let requestedHome = false
  let stop = false
  const countPress = (event: PointerEvent) => {
    // The relay repeats a press inside the content.
    if (event.isTrusted && requestedHome && rig.presentations.current[pressing] !== 'page') metLanding += 1
  }
  window.addEventListener('pointerdown', countPress, { capture: true })
  const clicker = (async () => {
    for (let turn = 0; !stop && !ctx.signal.aborted; turn++) {
      const index = turn % cardCount
      const point = pointAt(rig.cells.current[index], BUTTON_CENTER_Y)
      if (!point) continue
      if (rig.presentations.current[index] !== 'page') pressedBeforeLanded.add(index)
      pressing = index
      // Asked for between two presses, so that the next one is on its way
      // before any card has landed.
      if (mayLand && !requestedHome) {
        requestedHome = true
        rig.setRequested(false)
      }
      await pointer.click(point.x, point.y)
      sent[index] = (sent[index] ?? 0) + 1
    }
  })()
  await ctx.frames(3)
  mayLand = true
  const landed = await ctx.until(() => allPresent(rig, 'page'), SETTLE_LIMIT_MS)
  await ctx.frames(3)
  stop = true
  await clicker
  window.removeEventListener('pointerdown', countPress, { capture: true })
  await ctx.frames(SETTLE_FRAMES + 1)
  const miscounted = rig.records.slice(0, cardCount).flatMap((record, index) => {
    const counted = record.presses - (pressesBefore[index] ?? 0)
    const sentToCard = sent[index] ?? 0
    return counted === sentToCard ? [] : [`card ${index} sent ${sentToCard}, counted ${counted}`]
  })
  const unlanded = landed ? [] : [`Surfaces never landed: ${rig.presentations.current.map((value) => value ?? 'null').join(',')}`]
  return {
    faults: [...unlanded, ...miscounted],
    sent: sent.reduce((sum, value) => sum + value, 0),
    metLanding,
    notPressed: sent.flatMap((_, index) => pressedBeforeLanded.has(index) ? [] : [`card ${index}`]),
  }
}
