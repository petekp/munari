// Plume gate edit-event clauses — text inside an open IME composition holds,
// and evaporates only after it is committed; undo keeps the identity of the
// text it brings back. run.mjs passes in its page opener and field selector.
//
// A composition sends input events for each candidate, then commits with no
// further change when the shown candidate is accepted. Composed text that
// took ordinary clocks evaporated while the writer chose a candidate, and its
// commit left it gone. The clause holds the composition open past the
// default 1500 ms hold (plumeTuning.ts), then commits the same text.
//
// Undo changes text away from the selection. Read as an edit at the
// selection start, an undo with the caret at the page's start gave every
// letter a new clock, and evaporated text came back as ink. A letter typed
// over the same evaporated letter leaves the value unchanged, and React's
// onChange skipped it, so no ink appeared.
//
// An IME candidate can put the caret inside the composed text. Bounded by
// that caret, a candidate "Xome" over a selected, evaporated "Some" left
// "ome" as untouched text, still evaporated, while it was being composed.

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

const COMPOSED = 'か'

export async function verifyComposition(instance, url, openPage, inputSelector) {
  const page = await openPage(instance, url)
  await page.bringToFront()
  await page.focus(inputSelector)
  await page.evaluate((selector) => {
    const field = document.querySelector(selector)
    field.setSelectionRange(field.value.length, field.value.length)
  }, inputSelector)
  const phase = () => page.evaluate((text) => {
    const spans = [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
    return spans.filter((span) => span.textContent.endsWith(text)).at(-1)?.dataset.phase ?? null
  }, COMPOSED)
  const session = await page.createCDPSession()
  await session.send('Input.imeSetComposition', { text: COMPOSED, selectionStart: 1, selectionEnd: 1 })
  await new Promise((resolve) => setTimeout(resolve, 2500))
  const open = await phase()
  const value = await page.$eval(inputSelector, (field) => field.value.slice(-12))
  requireThat(value.endsWith(COMPOSED), `the composition never reached the field: ${JSON.stringify(value)}`)
  requireThat(open === 'held', `text inside an open composition left its hold: phase ${open}`)
  const holdMs = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('munari-lab-plume-tuning') ?? '{}').holdMs ?? 1500
    } catch {
      return 1500
    }
  })
  const committedAt = Date.now()
  await session.send('Input.insertText', { text: COMPOSED })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  requireThat(await phase() === 'held', 'committed text evaporated before its hold')
  await page.waitForFunction((text) => {
    const spans = [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
    const span = spans.filter((span) => span.textContent.endsWith(text)).at(-1)
    return span !== undefined && span.dataset.phase !== 'held'
  }, { timeout: 8000 }, COMPOSED).catch(() => {
    throw new Error('committed text never evaporated')
  })
  const heldFor = Date.now() - committedAt
  requireThat(heldFor >= holdMs, `committed text evaporated after ${heldFor} ms, inside its ${holdMs} ms hold`)
  const units = () => page.evaluate(() => [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
    .map((span) => [span.dataset.plumeUnit, span.dataset.phase]))
  const fieldText = () => page.$eval(inputSelector, (field) => field.value)
  const kept = { value: await fieldText(), units: await units() }
  // A separate word, in one undo step: a letter joined to the last word
  // would give that word a fresh clock, which undo cannot take back.
  await session.send('Input.insertText', { text: ' X' })
  await page.evaluate((selector) => document.querySelector(selector).setSelectionRange(0, 0), inputSelector)
  for (const type of ['keyDown', 'keyUp']) {
    await session.send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90,
      modifiers: 4, commands: type === 'keyDown' ? ['undo'] : [] })
  }
  const undone = { value: await fieldText(), units: await units() }
  requireThat(undone.value === kept.value, `undo did not restore the text: ${JSON.stringify(undone.value)}`)
  requireThat(JSON.stringify(undone.units.map(([id]) => id)) === JSON.stringify(kept.units.map(([id]) => id)) &&
    undone.units.every(([, phase]) => phase !== 'held'),
  `undo gave restored text new clocks: ${JSON.stringify({ kept: kept.units, undone: undone.units })}`)
  const first = undone.units[0]
  requireThat(first !== undefined, 'no text left to retype')
  await page.evaluate((selector) => document.querySelector(selector).setSelectionRange(0, 1), inputSelector)
  await page.keyboard.type(kept.value[0])
  const retyped = (await units())[0]
  requireThat(retyped?.[1] === 'held',
    `a letter typed over the same evaporated letter wrote no ink: ${JSON.stringify(retyped)}`)
  await session.detach()
  await page.close()
  await verifyCandidateInside(instance, url, openPage, inputSelector)
  return 'composed text holds until committed; undo keeps identity; retyping a letter writes ink; a candidate writes past its caret'
}

const TUNING_KEY = 'munari-lab-plume-tuning'

async function verifyCandidateInside(instance, url, openPage, inputSelector) {
  const page = await openPage(instance, url)
  const stored = await page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    let tuning = {}
    try {
      tuning = JSON.parse(raw ?? '{}')
    } catch {}
    localStorage.setItem(key, JSON.stringify({ ...tuning, releaseUnit: 'character' }))
    return raw
  }, TUNING_KEY)
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector(inputSelector, { visible: true })
    const firstFour = () => page.evaluate(() => [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
      .slice(0, 4).map((span) => [span.textContent, span.dataset.phase]))
    await page.waitForFunction(() => {
      const spans = [...document.querySelectorAll('.plume-mirror [data-plume-unit]')].slice(0, 4)
      return spans.length === 4 && spans.every((span) => span.dataset.phase !== 'held')
    }, { timeout: 10000 }).catch(async () => {
      throw new Error(`the first four letters never evaporated: ${JSON.stringify(await firstFour())}`)
    })
    await page.focus(inputSelector)
    const replaced = await page.evaluate((selector) => {
      const field = document.querySelector(selector)
      field.setSelectionRange(0, 4)
      return field.value.slice(0, 4)
    }, inputSelector)
    const session = await page.createCDPSession()
    const candidate = `X${replaced.slice(1)}`
    await session.send('Input.imeSetComposition', { text: candidate, selectionStart: 1, selectionEnd: 1 })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const composed = await firstFour()
    requireThat(composed.map(([text]) => text).join('') === candidate,
      `the candidate never reached the field: ${JSON.stringify(composed)}`)
    requireThat(composed.every(([, phase]) => phase === 'held'),
      `letters of a candidate past its caret kept their evaporated clocks: ${JSON.stringify(composed)}`)
    await session.detach()
  } finally {
    await page.evaluate((key, raw) => {
      if (raw === null) localStorage.removeItem(key)
      else localStorage.setItem(key, raw)
    }, TUNING_KEY, stored)
    await page.close()
  }
}
