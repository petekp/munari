// Hidden copy presses — clicks on the page where a Surface's HTML is parked,
// while the scene shows that Surface (decisions.md #39).
//
// The law: the page button under the parked HTML hears the click, and nothing in
// the parked HTML does. A press on the card where the scene draws it still
// reaches the card's own button once. It goes first, so the click on the page
// also shows that the hit test it opened the parked HTML for has shut it again.
//
// Each case then plants its own fault: a style rule turns the parked HTML's face
// back to the reader, and the same click must land in it. Without that, a click
// aimed beside the parked HTML would pass.
//
// The fault, 2026-12-27: a parked button at the top left of the viewport took
// real clicks meant for the page, on both bindings: every relayed card, and
// every `pointerEvents="none"` card whose content sets `pointer-events: auto`.
//
// A nested card's page slot is inside the parked HTML of the card around it, so
// the scene draws the inner card at that slot, near the top left. The press
// aims there.

const TIMEOUT_MS = 15_000
const OPEN_FACE = '[data-munari-parked] { backface-visibility: visible !important; }'
/** Each case's card, and the slot and button its press in the scene is aimed at. */
const CARDS = [
  { card: 'relay', drawn: { slot: 'cardSlot', button: 'card' } },
  { card: 'inert', drawn: null },
  { card: 'nested', drawn: { slot: 'innerSlot', button: 'inner' } },
]

function centerOf(page, id) {
  return page.evaluate((id) => {
    const { left, top, width, height } = document.getElementById(id).getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  }, id)
}

/**
 * Moves the mouse at a point until the browser aims it at the canvas, or past it. A three.js canvas
 * starts taking the mouse only on a move, so one move made before the scene drew the card there
 * would leave the canvas clear for good.
 */
async function aimAt(page, { x, y }, takenByCanvas) {
  const deadline = Date.now() + TIMEOUT_MS
  for (let move = 0; Date.now() < deadline; move++) {
    await page.mouse.move(x + (move % 2), y)
    const isAimed = await page.evaluate((x, y, wanted) => {
      const top = document.elementFromPoint(x, y)
      const isRenderer = top instanceof HTMLCanvasElement && !top.hasAttribute('data-munari-parked')
      return isRenderer === wanted
    }, x, y, takenByCanvas)
    if (isAimed) return
  }
  throw new Error(`the canvas ${takenByCanvas ? 'never took' : 'kept'} the mouse at ${x}, ${y}`)
}

/** Every click one press at a point caused, once the browser aims the press at the canvas, or past it. */
async function pressAt(page, point, takenByCanvas) {
  await aimAt(page, point, takenByCanvas)
  await page.evaluate(() => { window.__parked.clicks.length = 0 })
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => window.__parked.clicks.some((click) => click.trusted), { timeout: TIMEOUT_MS })
  return page.evaluate(() => window.__parked.clicks)
}

async function pressCard(browser, url, { drawn }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const seen = { errors, inScene: null, onPage: null, planted: null }
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__parked?.ready, { timeout: TIMEOUT_MS })
    await page.evaluate(() => window.__parked.show(true))
    await page.waitForFunction(() => {
      const shown = Object.values(window.__parked.presentations)
      const cards = document.getElementById('innerSlot') ? 2 : 1
      return shown.length === cards && shown.every((side) => side === 'scene')
    }, { timeout: TIMEOUT_MS })
    if (drawn) seen.inScene = await pressAt(page, await centerOf(page, drawn.slot), true)
    const parkedButton = await centerOf(page, 'card')
    seen.onPage = await pressAt(page, parkedButton, false)
    await page.addStyleTag({ content: OPEN_FACE })
    seen.planted = await pressAt(page, parkedButton, false)
  } catch (error) {
    errors.push(`apparatus: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await page.close()
  }
  return seen
}

const names = (clicks) => clicks.map(({ id, parked }) => (parked ? `${id} in the parked HTML` : id)).join(', ') || 'nothing'

/** Why a case broke the law, or null. */
export function parkedPressFailure({ errors, inScene, onPage, planted }, drawn) {
  if (errors.length) return errors.join('; ')
  const relayed = inScene?.filter((click) => !click.trusted) ?? []
  const pressedCardOnce = relayed.length === 1 && relayed[0].id === drawn?.button
  if (drawn && !pressedCardOnce) return `a press on the card in the scene reached ${names(relayed)}, not ${drawn.button} once`
  const pageHeardAlone = onPage.length === 1 && onPage[0].id === 'page'
  if (!pageHeardAlone) return `a click on the page reached ${names(onPage)}`
  const faultCaught = planted.some((click) => click.trusted && click.parked)
  if (!faultCaught) return `apparatus: with the parked HTML's face shown, the click reached ${names(planted)}, so it was not aimed at the parked HTML`
  return null
}

/** The three cases on both bindings. */
export async function pressParkedCopies(browser, url) {
  const results = []
  for (const [name, binding] of [['three.js', 'three'], ['/gpu', 'gpu']]) {
    for (const { card, drawn } of CARDS) {
      const seen = await pressCard(browser, `${url}?binding=${binding}&card=${card}`, { drawn })
      results.push({ label: `parked HTML, ${card} card, ${name}`, seen, failure: parkedPressFailure(seen, drawn) })
    }
  }
  return results
}
