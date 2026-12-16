// Plume gate focus clause — where focus lands on load and when the field
// shows its ring. run.mjs passes in its page opener and field selector.

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

// A mouse visitor lands in the field on load with no ring, also when the
// window's focus event comes again; reaching the field
// by key draws the ring, also from the page around the site's frame; a click
// does not, and clears it, nor does focus returning after typing; a touch visitor's keyboard
// stays closed until they tap.
export async function verifyFocus(instance, url, openPage, inputSelector) {
  const focusState = (page) => page.evaluate((selector) => ({
    focused: document.activeElement === document.querySelector(selector),
    ring: getComputedStyle(document.querySelector('.plume-sheet')).outlineStyle !== 'none',
    finePointer: matchMedia('(hover: hover) and (pointer: fine)').matches,
  }), inputSelector)
  const page = await openPage(instance, url)
  await page.waitForFunction((selector) => document.activeElement === document.querySelector(selector),
    { timeout: 3000 }, inputSelector)
  const loaded = await focusState(page)
  requireThat(loaded.finePointer && !loaded.ring,
    `a mouse visitor's load focus drew the keyboard ring: ${JSON.stringify(loaded)}`)
  // The load focus took the window's focus, so a later window focus event
  // with no press between is not a key's arrival.
  const loadHadWindow = await page.evaluate(() => document.hasFocus())
  requireThat(loadHadWindow, 'the gate page loaded without window focus, so this clause cannot run')
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')))
  const shown = await focusState(page)
  requireThat(shown.focused && !shown.ring,
    `a window focus event after a mouse visitor's load drew the keyboard ring: ${JSON.stringify(shown)}`)
  await page.keyboard.press('Tab')
  requireThat(!(await focusState(page)).focused, 'Tab did not move focus out of the field')
  await page.keyboard.down('Shift')
  await page.keyboard.press('Tab')
  await page.keyboard.up('Shift')
  const keyed = await focusState(page)
  requireThat(keyed.focused && keyed.ring, `Shift+Tab back into the field drew no ring: ${JSON.stringify(keyed)}`)
  await page.click(inputSelector)
  const pressed = await focusState(page)
  requireThat(pressed.focused && !pressed.ring, `the ring stayed through a click in the keyed field: ${JSON.stringify(pressed)}`)
  await page.evaluate(() => document.activeElement.blur())
  await page.click(inputSelector)
  const clicked = await focusState(page)
  requireThat(clicked.focused && !clicked.ring, `a click into the field drew the keyboard ring: ${JSON.stringify(clicked)}`)
  await page.keyboard.type('a')
  await page.evaluate((selector) => {
    const field = document.querySelector(selector)
    field.blur()
    field.focus()
  }, inputSelector)
  const returned = await focusState(page)
  requireThat(returned.focused && !returned.ring,
    `focus returning to a clicked field after typing drew the keyboard ring: ${JSON.stringify(returned)}`)
  await page.close()
  await verifyFramedTab(instance, url, inputSelector)
  const touch = await openPage(instance, url, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  await touch.waitForSelector('.plume-page')
  await new Promise((resolve) => setTimeout(resolve, 500))
  const touched = await focusState(touch)
  requireThat(!touched.finePointer, `touch emulation still reports a fine pointer: ${JSON.stringify(touched)}`)
  requireThat(!touched.focused, 'a touch visitor\'s load focused the field and would open the keyboard')
  await touch.close()
  return 'field focused on load for a fine pointer, not for touch; focus ring after Shift+Tab and Tab into the site frame, none after a click'
}

// The site shows the scene in a frame, which loads and takes a click with no
// ring. After focus leaves the frame for the site, Tab in the site reaches
// the field with no key press the frame's window sees, and must still draw
// the ring, which a ring left over from load or the click would fake.
async function verifyFramedTab(instance, url, inputSelector) {
  const host = await instance.newPage()
  await host.setViewport({ width: 1300, height: 960, deviceScaleFactor: 1 })
  await host.goto(url.replace('&framed', ''), { waitUntil: 'domcontentloaded' })
  const frame = await host.waitForFrame((candidate) => {
    const params = URL.parse(candidate.url())?.searchParams
    return params?.get('scene') === 'plume' && params.has('framed')
  })
  await frame.waitForSelector(inputSelector, { visible: true })
  await new Promise((resolve) => setTimeout(resolve, 500))
  const framedLoad = await frame.evaluate(() => getComputedStyle(document.querySelector('.plume-sheet')).outlineStyle !== 'none')
  requireThat(!framedLoad, 'the framed scene drew the keyboard ring on load')
  await frame.click(inputSelector)
  const framedClick = await frame.evaluate((selector) => ({
    focused: document.activeElement === document.querySelector(selector),
    ring: getComputedStyle(document.querySelector('.plume-sheet')).outlineStyle !== 'none',
  }), inputSelector)
  requireThat(framedClick.focused && !framedClick.ring,
    `a click in the framed field did not focus it without a ring: ${JSON.stringify(framedClick)}`)
  await frame.evaluate(() => {
    window.__plumeKeysSeen = 0
    window.addEventListener('keydown', () => { window.__plumeKeysSeen++ }, true)
  })
  const state = () => frame.evaluate((selector) => ({
    focused: document.hasFocus() && document.activeElement === document.querySelector(selector),
    ring: getComputedStyle(document.querySelector('.plume-sheet')).outlineStyle !== 'none',
    keysSeen: window.__plumeKeysSeen,
  }), inputSelector)
  await host.evaluate(() => document.activeElement.blur())
  requireThat(!(await frame.evaluate(() => document.hasFocus())), 'the frame kept focus after a press in the site')
  let reached = await state()
  let presses = 0
  while (!reached.focused && presses < 80) {
    await host.keyboard.press('Tab')
    presses++
    reached = await state()
  }
  requireThat(reached.focused, 'Tab from the site shell never reached the framed field')
  requireThat(reached.keysSeen === 0,
    `the frame saw ${reached.keysSeen} key presses before the field, so this clause no longer tests focus from outside`)
  requireThat(reached.ring, `Tab into the framed field drew no ring after ${presses} presses: ${JSON.stringify(reached)}`)
  await host.close()
}
