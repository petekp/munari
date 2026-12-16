// Genie's window drags through a resize, for gate:lab-interactions: what
// a page resize under a held or resting window does to it, and a drag of a
// window that starts past a bound. genie-layout.mjs runs these and its
// header says what each requires.

import { centre, dragTitlebar, DRAG_STEPS, expectNone, nextFrame, openGenie, PHONE, RESIZED_PHONE, roomBelow, setFrame, SHORTER_PHONE, SIDEWAYS_CLAIM_PX, sunkWindows, WINDOWS } from './genie-page.mjs'

// A window put at the desk's bottom at 390x844 must end above its tile when
// the page shrinks under a held drag: released there, or lifted 100 px and
// let go with Escape, which puts it back at the bottom of a desk that is no
// longer there.
export async function checkDragThroughResize(ctx) {
  if (!(await openGenie(ctx, PHONE))) return false
  const { page } = ctx
  for (const ending of ['released', 'let go with Escape', 'carried back down and released']) {
    await setFrame(page, PHONE)
    const dyOf = () => page.evaluate(() => document.querySelector('.gen-slot[data-win="scheda"]').style.getPropertyValue('--dy'))
    const startRoom = await page.evaluate(roomBelow, 'scheda')
    let wantRoom = 0
    let pressedAt = null
    let heldDy = null
    await dragTitlebar(page, 'scheda', startRoom)
    if (ending !== 'released') {
      await page.mouse.up()
      await nextFrame(page)
      heldDy = await dyOf()
      pressedAt = await dragTitlebar(page, 'scheda', -100)
      wantRoom = 100
    }
    const room = await page.evaluate(roomBelow, 'scheda')
    if (Math.abs(room - wantRoom) > 1) {
      ctx.problems.push(`genie: a titlebar drag left the window scheda ${room} px above the desk's bottom, not ${wantRoom} px, so the drag through a resize was not checked`)
      await page.mouse.up()
      return false
    }
    await setFrame(page, RESIZED_PHONE)
    if (ending === 'carried back down and released') {
      const lifted = await page.evaluate(() => document.querySelector('.gen-slot[data-win="scheda"]').style.getPropertyValue('--fy'))
      if (!(parseFloat(lifted) < 0)) {
        ctx.problems.push(`genie: the held window scheda was not lifted (--fy ${lifted || 'unset'}) when the page shrank to 390x550, so carrying it back down was not checked`)
        await page.mouse.up()
        return false
      }
      for (let step = 1; step <= DRAG_STEPS; step++) {
        await page.mouse.move(pressedAt.x, pressedAt.y - 100 + (100 * step) / DRAG_STEPS)
        await nextFrame(page)
      }
      const held = await page.evaluate(roomBelow, 'scheda')
      if (held < -1) ctx.problems.push(`genie: the window scheda, held through the shrink to 390x550 and carried back down, went ${-held} px past the desk's bottom`)
    }
    if (ending === 'let go with Escape') await page.keyboard.press('Escape')
    await page.mouse.up()
    await nextFrame(page)
    await nextFrame(page)
    if (ending === 'let go with Escape' && Math.abs(parseFloat(await dyOf()) - parseFloat(heldDy)) > 0.5) ctx.problems.push(`genie: Escape left the window scheda at --dy ${await dyOf()}, not back at ${heldDy} where the drag began`)
    await expectNone(ctx, (w) => `the window ${w}, ${ending} after the page shrank to 390x550 under the drag, reaches below the top of its dock tile`, sunkWindows, ['scheda'])
  }
  return true
}

// A window left at the desk's bottom is lifted when the page shrinks under
// it, and must go back down when the page grows again: a lift that one desk
// needed must not outlive it (genieDeskBounds.ts). Lifted and then held,
// it must stay under the hand when the page loses 1 px of height, as a
// phone's toolbar does.
export async function checkRestingThroughResize(ctx) {
  const { page } = ctx
  await setFrame(page, PHONE)
  await dragTitlebar(page, 'scheda', await page.evaluate(roomBelow, 'scheda'))
  await page.mouse.up()
  await nextFrame(page)
  const before = await page.evaluate(roomBelow, 'scheda')
  await setFrame(page, RESIZED_PHONE)
  const lifted = await page.evaluate(() => document.querySelector('.gen-slot[data-win="scheda"]').style.getPropertyValue('--fy'))
  await setFrame(page, PHONE)
  const after = await page.evaluate(roomBelow, 'scheda')
  if (Math.abs(before) > 1 || !(parseFloat(lifted) < 0)) {
    ctx.problems.push(`genie: the window scheda, left ${before} px above the desk's bottom at 390x844, was not lifted (--fy ${lifted || 'unset'}) when the page shrank to 390x550, so the return was not checked`)
    return false
  }
  if (Math.abs(after) > 1) ctx.problems.push(`genie: the window scheda, lifted when the page shrank to 390x550, stayed ${after} px above the desk's bottom when the page grew back to 390x844`)
  await setFrame(page, RESIZED_PHONE)
  const relifted = await page.evaluate(() => document.querySelector('.gen-slot[data-win="scheda"]').style.getPropertyValue('--fy'))
  if (!(parseFloat(relifted) < 0)) {
    ctx.problems.push(`genie: the window scheda was not lifted (--fy ${relifted || 'unset'}) when the page shrank to 390x550 again, so a held lifted window was not checked`)
    return false
  }
  await checkEscapeAfterLift(ctx)
  await dragTitlebar(page, 'scheda', -100)
  const held = await page.evaluate(titlebarTop, 'scheda')
  await setFrame(page, { width: RESIZED_PHONE.width, height: RESIZED_PHONE.height - 1 })
  const moved = (await page.evaluate(titlebarTop, 'scheda')) - held
  await page.mouse.up()
  if (Math.abs(moved) > 1) ctx.problems.push(`genie: the window scheda, lifted at 390x550 and held, moved ${moved} px under the hand when the page lost 1 px of height`)
  return true
}
// Escape must put back the visitor's offset and the desk's lift as they
// were before the drag. Putting back the drag's own start, which holds the
// lift, would keep that lift once the desk grows.
async function checkEscapeAfterLift(ctx) {
  const { page } = ctx
  const offsets = () => page.evaluate(() => {
    const style = document.querySelector('.gen-slot[data-win="scheda"]').style
    return { dy: parseFloat(style.getPropertyValue('--dy')), fy: parseFloat(style.getPropertyValue('--fy')) }
  })
  const before = await offsets()
  await dragTitlebar(page, 'scheda', -100)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await nextFrame(page)
  await nextFrame(page)
  const after = await offsets()
  if (Math.abs(after.dy - before.dy) > 0.5 || Math.abs(after.fy - before.fy) > 0.5) ctx.problems.push(`genie: Escape after a drag of the lifted window scheda left --dy ${after.dy} and --fy ${after.fy}, not ${before.dy} and ${before.fy} as before the drag`)
}

// At 360x480 a back window's titlebar sits above the desk's top by design.
// Dragged down 20 px and back up 20 px, it must come back to where it was:
// the drag may not take it further above the desk, but it may return.
export async function checkBackWindowReturns(ctx) {
  if (!(await openGenie(ctx, SHORTER_PHONE))) return false
  const { page } = ctx
  const win = await page.evaluate((windows, sideways) => {
    const desk = document.querySelector('.gen-desk').getBoundingClientRect()
    return windows.find((w) => {
      const title = [...document.querySelectorAll(`.gen-slot[data-win="${w}"] .gen-title`)].find((el) => !el.closest('[data-munari-snapshot]'))
      const r = title.getBoundingClientRect()
      const y = r.y + r.height / 2
      const pressed = [r.x + r.width / 2, r.x + r.width / 2 + sideways].every((x) => document.elementFromPoint(x, y)?.closest('.gen-slot')?.dataset.win === w)
      const bar = title.closest('.gen-titlebar').getBoundingClientRect()
      return bar.top < desk.top && y > 0 && pressed
    })
  }, WINDOWS, SIDEWAYS_CLAIM_PX)
  if (!win) {
    ctx.problems.push('genie: at 360x480 no back window has a titlebar above the desk that a press can reach, so its drag back was not checked')
    return false
  }
  const bar = await centre(page, `.gen-slot[data-win="${win}"] .gen-title`)
  const x = bar.x + SIDEWAYS_CLAIM_PX
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  await page.mouse.move(x, bar.y)
  await nextFrame(page)
  const start = await page.evaluate(titlebarTop, win)
  for (const [from, to] of [[0, BACK_DRAG_PX], [BACK_DRAG_PX, 0]]) {
    for (let step = 1; step <= DRAG_STEPS; step++) {
      await page.mouse.move(x, bar.y + from + ((to - from) * step) / DRAG_STEPS)
      await nextFrame(page)
    }
    if (to > 0 && Math.abs((await page.evaluate(titlebarTop, win)) - start - BACK_DRAG_PX) > 1) {
      ctx.problems.push(`genie: at 360x480 the back window ${win} did not follow a ${BACK_DRAG_PX} px drag down, so its drag back was not checked`)
      await page.mouse.up()
      return false
    }
  }
  const back = (await page.evaluate(titlebarTop, win)) - start
  await page.mouse.up()
  if (Math.abs(back) > 1) ctx.problems.push(`genie: at 360x480 the back window ${win}, dragged ${BACK_DRAG_PX} px down and back up, stayed ${back} px from where it started`)
  return true
}
const BACK_DRAG_PX = 20

const titlebarTop = (win) => [...document.querySelectorAll(`.gen-slot[data-win="${win}"] .gen-titlebar`)].find((el) => !el.closest('[data-munari-snapshot]')).getBoundingClientRect().top
