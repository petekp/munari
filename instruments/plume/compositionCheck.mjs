// Plume gate composition clause — text inside an open IME composition holds,
// and evaporates only after it is committed. run.mjs passes in its page opener
// and field selector.
//
// A composition sends input events for each candidate, then commits with no
// further change when the shown candidate is accepted. Composed text that
// took ordinary clocks evaporated while the writer chose a candidate, and its
// commit left it gone. The clause holds the composition open past the
// default 1500 ms hold (plumeTuning.ts), then commits the same text.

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
  await session.send('Input.insertText', { text: COMPOSED })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  requireThat(await phase() === 'held', 'committed text evaporated before its hold')
  await page.waitForFunction((text) => {
    const spans = [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
    return spans.filter((span) => span.textContent.endsWith(text)).at(-1)?.dataset.phase !== 'held'
  }, { timeout: 8000 }, COMPOSED).catch(() => {
    throw new Error('committed text never evaporated')
  })
  await session.detach()
  await page.close()
  return 'composed text holds until committed'
}
