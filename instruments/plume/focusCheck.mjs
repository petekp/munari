// Plume gate focus clause — where focus lands on load and when the field
// shows its ring. run.mjs passes in its page opener and field selector.

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

// A mouse visitor lands in the field on load with no ring; reaching the field
// by key draws the ring; a click does not; a touch visitor's keyboard stays
// closed until they tap.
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
  await page.keyboard.press('Tab')
  requireThat(!(await focusState(page)).focused, 'Tab did not move focus out of the field')
  await page.keyboard.down('Shift')
  await page.keyboard.press('Tab')
  await page.keyboard.up('Shift')
  const keyed = await focusState(page)
  requireThat(keyed.focused && keyed.ring, `Shift+Tab back into the field drew no ring: ${JSON.stringify(keyed)}`)
  await page.evaluate(() => document.activeElement.blur())
  await page.click(inputSelector)
  const clicked = await focusState(page)
  requireThat(clicked.focused && !clicked.ring, `a click into the field drew the keyboard ring: ${JSON.stringify(clicked)}`)
  await page.close()
  const touch = await openPage(instance, url, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  await touch.waitForSelector('.plume-page')
  await new Promise((resolve) => setTimeout(resolve, 500))
  const touched = await focusState(touch)
  requireThat(!touched.finePointer, `touch emulation still reports a fine pointer: ${JSON.stringify(touched)}`)
  requireThat(!touched.focused, 'a touch visitor\'s load focused the field and would open the keyboard')
  await touch.close()
}
