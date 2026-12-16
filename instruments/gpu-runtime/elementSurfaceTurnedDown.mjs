// ElementSurface turned-down copy check — a copy a placement refusal turned
// down is built again once the canvas can place it, and a placement refusal
// the Surface published stands until a build lands (decisions/element-copy.md
// #124).
//
// The canvas answers for placement before each build, as each copy lands and
// when it comes ready. An ancestor's `rotate` between 0deg and 3deg is a
// placement-only change (elementCopyFollow.ts), so it starts no build, and
// 3deg refuses placement. The first write crosses none, which rebuilds, so the
// case sets 0deg before it starts. SurfaceCanvas stays on the page after a
// second renderer loss within REPEATED_LOSS_MS, so the case loads the form with
// the Surface five times, one loss per load, and asks, engine by engine, for:
// - a change made under the rotated ancestor turned down: the Surface
//   refused 'placement-transform' and no copy built;
// - with the ancestor straight, a renderer loss whose new canvas builds the
//   turned-down copy once, and keeps the refusal until that build lands;
// - a build admitted after a turn-down and held from landing across a
//   renderer loss: the refusal stands through the new canvas's arrival;
// - a copy that lands after the ancestor rotated refused, and that refusal
//   standing through a renderer loss while a build admitted after the
//   ancestor straightened is held from landing;
// - with the form's input focused, another owner's hold blurring it: after a
//   turn-down, no focus look measured against the copy behind the page, and
//   the loss builds the turned-down copy; after a landing refusal on a
//   current copy, the look measured, and the loss lifting the refusal.
// The fixture's `copiesBuilt` counts finished builds, including one whose copy
// a refusal keeps out of the page, and `focusLooksMeasured` counts the blurred
// reads the follower took as the look focus gave the copy. The Surface's own
// hold is off the form while it is refused, so the input takes focus then.
//
// copyPlacementFaults.mjs serves the deliberate faults: `ready-skips-retry`
// leaves the turned-down copy unbuilt at ready, `ready-publishes-turned-down`
// lifts the refusal before that build lands, `ready-publishes-retry` publishes
// the old copy while the retry runs, `admit-forgets-refusal` lets a build
// admitted after a landing refusal drop it, `copy-skips-placement` draws
// a landing copy without asking the canvas, `follower-forgets-turn-down`
// treats the copy on show as current after a turn-down, and
// `measurement-asks-admit` counts a blurred read as a build.

import assert from 'node:assert/strict'
import { openElementSurface } from './elementSurfaceCheck.mjs'

// Long enough for a status the canvas publishes to reach the fixture's log.
const STATUS_WAIT_MS = 300
const WAIT = { timeout: 10_000 }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const rotateAncestor = (page, rotated) => page.evaluate((rotated) => {
  const column = document.getElementById('column')
  if (!column) throw new Error('the turned-down case needs #column, an ancestor of the form')
  column.style.rotate = rotated ? '3deg' : '0deg'
}, rotated)
const refusal = (page) => page.evaluate(() => window.elementSurfaceProof.statuses.at(-1)?.reason ?? null)
const built = (page) => page.evaluate(() => window.elementSurfaceProof.copiesBuilt ?? 0)
const touch = (page) => page.evaluate(() => window.elementSurfaceProof.touch())
const quiet = (page, name) => page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), WAIT)
  .catch(() => assert.fail(`${name}: the copy follower never went quiet`))
const lifted = (page, name, message) => page.waitForFunction(() => window.elementSurfaceProof.statuses.at(-1)?.reason === null, WAIT)
  .catch(() => assert.fail(`${name}: ${message}`))

/** Holds every copy that finishes building until `landHeldCopies`. */
const holdCopies = (page) => page.evaluate(() => {
  const proof = window.elementSurfaceProof
  proof.heldCopies = []
  proof.delayCopy = (arrive) => { proof.heldCopies.push(arrive) }
})
const landHeldCopies = (page) => page.evaluate(() => {
  const proof = window.elementSurfaceProof
  proof.delayCopy = undefined
  for (const arrive of proof.heldCopies.splice(0)) arrive()
})
const measured = (page) => page.evaluate(() => window.elementSurfaceProof.focusLooksMeasured ?? 0)

/** Rotates the ancestor, changes the form, and focuses its input once the refusal gives the page the form; leaves the ancestor rotated. */
async function focusWhileRefused(page, name) {
  await quiet(page, name)
  await rotateAncestor(page, true)
  await touch(page)
  await page.waitForFunction(() => window.elementSurfaceProof.presentations.at(-1) === 'page', WAIT)
    .catch(() => assert.fail(`${name}: the placement refusal did not give the page the form`))
  await page.focus('#email')
  assert.equal(await page.evaluate(() => document.activeElement?.id ?? ''), 'email', `${name}: the input did not take focus, so the case tests nothing`)
  await quiet(page, name)
}

/** Holds the form for another owner, which blurs its input, and waits for the follower. */
async function blurByForeignHold(page, name) {
  await page.evaluate(() => window.elementSurfaceProof.holdFormForeign(true))
  await sleep(STATUS_WAIT_MS)
  await quiet(page, name)
  assert.notEqual(await page.evaluate(() => document.activeElement?.id ?? ''), 'email', `${name}: the hold did not blur the input, so the case tests nothing`)
}

const heldCopy = (page, name) => page.waitForFunction(() => window.elementSurfaceProof.heldCopies.length > 0, WAIT)
  .catch(() => assert.fail(`${name}: no copy built`))

/** Loses the renderer and waits for the next canvas to come ready. */
async function loseRenderer(page, name) {
  await page.evaluate(() => { window.elementSurfaceProof.ready = false })
  assert.equal(await page.evaluate(() => window.elementSurfaceProof.loseDevice()), true, `${name}: no renderer to lose`)
  await page.waitForFunction(() => window.elementSurfaceProof.ready, WAIT)
    .catch(() => assert.fail(`${name}: no canvas came ready after the renderer loss`))
  await sleep(STATUS_WAIT_MS)
}

/** Rotates the ancestor, changes the form and asks for the build that change starts turned down; leaves the ancestor straight again. */
async function turnDown(page, name) {
  await quiet(page, name)
  const before = await built(page)
  await rotateAncestor(page, true)
  await touch(page)
  await page.waitForFunction(() => window.elementSurfaceProof.statuses.at(-1)?.reason === 'placement-transform', WAIT)
    .catch(() => assert.fail(`${name}: the rotated ancestor did not refuse the build, so the case tests nothing`))
  await quiet(page, name)
  assert.equal(await built(page), before, `${name}: a copy built under the rotated ancestor`)
  await rotateAncestor(page, false)
  await sleep(STATUS_WAIT_MS)
  assert.equal(await built(page), before, `${name}: straightening the ancestor built the copy, so the case cannot test the canvas's retry`)
  assert.equal(await refusal(page), 'placement-transform', `${name}: the refusal lifted with no copy built`)
  return before
}

/** Runs `check` on a fresh load with the scene drawn and the ancestor straight. */
async function onFreshLoad(browser, baseUrl, engine, name, check) {
  const { page, errors } = await openElementSurface(browser, baseUrl, 1, `engine=${engine}`)
  try {
    await page.waitForFunction(() => window.elementSurfaceProof.presentations.at(-1) === 'scene', WAIT)
      .catch(() => assert.fail(`${name}: the scene never drew the copy`))
    await rotateAncestor(page, false)
    await check(page)
    const unexpected = errors.filter((error) => !/device|lost/i.test(error))
    assert.deepEqual(unexpected, [], `${name} errors: ${unexpected.join('; ')}`)
    return await built(page)
  } finally {
    await page.close()
  }
}

async function checkTurnedDown(browser, baseUrl, { engine }) {
  const name = `turned-down ${engine}`
  const retried = await onFreshLoad(browser, baseUrl, engine, name, async (page) => {
    const before = await turnDown(page, name)
    await holdCopies(page)
    await loseRenderer(page, name)
    await heldCopy(page, name).catch(() => assert.fail(`${name}: after the renderer loss the canvas did not build the copy a placement refusal turned down`))
    assert.equal(await refusal(page), 'placement-transform', `${name}: the canvas's arrival lifted the refusal before the turned-down build landed`)
    await landHeldCopies(page)
    await lifted(page, name, 'the turned-down build landed and the refusal stood')
    await quiet(page, name)
    assert.equal(await built(page), before + 1, `${name}: the canvas built the turned-down copy ${await built(page) - before} times`)
  })

  const held = await onFreshLoad(browser, baseUrl, engine, name, async (page) => {
    await turnDown(page, name)
    await holdCopies(page)
    await touch(page)
    await heldCopy(page, name)
    await loseRenderer(page, name)
    assert.equal(await refusal(page), 'placement-transform', `${name}: the canvas's arrival published the old copy while the build it turned down ran again`)
    await landHeldCopies(page)
    await lifted(page, name, 'the held copy landed and the refusal stood')
  })

  const landing = await onFreshLoad(browser, baseUrl, engine, name, async (page) => {
    await quiet(page, name)
    await holdCopies(page)
    await touch(page)
    await heldCopy(page, name)
    await rotateAncestor(page, true)
    await landHeldCopies(page)
    await quiet(page, name)
    await sleep(STATUS_WAIT_MS)
    assert.equal(await refusal(page), 'placement-transform', `${name}: a copy that landed under a rotated ancestor was drawn`)

    await rotateAncestor(page, false)
    await holdCopies(page)
    await touch(page)
    await heldCopy(page, name)
    await loseRenderer(page, name)
    assert.equal(await refusal(page), 'placement-transform', `${name}: the canvas's arrival lifted the landing refusal onto the old copy while a new build ran`)
    await landHeldCopies(page)
    await lifted(page, name, 'the build after the landing refusal landed and the refusal stood')
  })
  const blurredBehind = await onFreshLoad(browser, baseUrl, engine, name, async (page) => {
    await focusWhileRefused(page, name)
    await rotateAncestor(page, false)
    await sleep(STATUS_WAIT_MS)
    assert.equal(await refusal(page), 'placement-transform', `${name}: the refusal lifted with no copy built`)
    const before = await built(page)
    const looks = await measured(page)
    await blurByForeignHold(page, name)
    assert.equal(await measured(page), looks, `${name}: a hold blurred the form while its copy was behind the page, and the follower measured the focus look against that older copy`)
    await loseRenderer(page, name)
    await lifted(page, name, 'after a hold blurred the form, the renderer loss did not build the copy a placement refusal turned down')
    await quiet(page, name)
    assert.equal(await built(page), before + 1, `${name}: the canvas built the turned-down copy ${await built(page) - before} times after the hold`)
  })

  const blurredCurrent = await onFreshLoad(browser, baseUrl, engine, name, async (page) => {
    await focusWhileRefused(page, name)
    await rotateAncestor(page, false)
    await holdCopies(page)
    await touch(page)
    await heldCopy(page, name)
    await rotateAncestor(page, true)
    await landHeldCopies(page)
    await quiet(page, name)
    await sleep(STATUS_WAIT_MS)
    assert.equal(await refusal(page), 'placement-transform', `${name}: a copy that landed under a rotated ancestor was drawn`)
    await rotateAncestor(page, false)
    const looks = await measured(page)
    await blurByForeignHold(page, name)
    assert.equal(await measured(page), looks + 1, `${name}: the hold's blurred read measured no focus look, so the case tests nothing`)
    await loseRenderer(page, name)
    await lifted(page, name, 'after a hold measured the focus look, the renderer loss left the landing refusal standing on a current copy')
  })
  return { built: { retried, held, landing, blurredBehind, blurredCurrent } }
}

export const turnedDownCases = ['native', 'snapdom'].map((engine) => (
  { label: `turned-down ${engine}`, run: (browser, baseUrl) => checkTurnedDown(browser, baseUrl, { engine }) }
))
