// The isolated-field case — typing in a field listed in `isolatedTextInputs`
// draws what a full capture of the same state draws, to the pixel.
//
// Such a field is captured alone after a key, and everything else in the
// picture is kept. The fault this answers: WebKit ignored the offset that
// cropped the field out of the card, so in Safari the field went blank while
// the user typed (2026-12-28, platform.md #59).
//
// A key that was drawn by a full capture proves nothing here, so it fails the
// case. isolatedField.ts says how the page tells the two captures apart.
//
// Limits: it reads the capture's canvas, not a scene. It does not ask for CPU
// storage, where a field's text can be drawn without a capture;
// gate:input-regions covers that in Chrome.

const STEPS = [
  { name: 'typing one letter', keys: ['w'], value: 'w' },
  // The second key can reuse the first key's capture of the field.
  { name: 'typing two more', keys: ['w', 'w'], value: 'www' },
  { name: 'deleting one letter', keys: ['Backspace'], value: 'ww' },
  { name: 'deleting the rest', keys: ['Backspace', 'Backspace'], value: '' },
]

/** Polls the page until `read`, a method of `window.__isolatedField`, answers. */
async function answer(page, read, missing) {
  try {
    const handle = await page.waitForFunction((read) => window.__isolatedField[read](), read)
    return await handle.jsonValue()
  } catch (error) {
    throw new Error(`${missing}: ${error.message}`)
  }
}

/** Types and deletes in the page isolatedField.ts makes, and throws on the first step that is not drawn as a full capture draws it. */
export async function typeInIsolatedField(page) {
  await answer(page, 'ready', 'the card was never captured')
  await page.locator('#field').focus()
  await page.evaluate(() => window.__isolatedField.startFullCapture())
  await answer(page, 'againstFullCapture', 'no full capture of the focused field')
  for (const { name, keys, value } of STEPS) {
    let fieldCaptures = 0
    for (const key of keys) {
      await page.evaluate(() => window.__isolatedField.beforeKey())
      await page.keyboard.press(key)
      const drawn = await answer(page, 'keyDrawn', `${name}: ${key} changed nothing in the picture`)
      if (drawn.cardCaptures) throw new Error(`${name}: ${key} was drawn by a full capture, not by one of the field alone`)
      fieldCaptures += drawn.fieldCaptures
    }
    if (fieldCaptures === 0) throw new Error(`${name}: the field was never captured`)
    const held = await page.locator('#field').inputValue()
    if (held !== value) throw new Error(`${name}: the field holds ${JSON.stringify(held)}, not ${JSON.stringify(value)}`)
    await page.evaluate(() => window.__isolatedField.startFullCapture())
    const { pixels, levels } = await answer(page, 'againstFullCapture', `${name}: no full capture to compare with`)
    if (pixels) throw new Error(`${name}: ${pixels} px differ from a full capture, by up to ${levels} levels`)
  }
}
