import assert from 'node:assert/strict'

export async function checkCanvasOverlay({ page, url, rows }) {
  const open = async (variant) => {
    await page.goto(`${url}?overlay=${variant}`, { waitUntil: 'load' })
    await page.waitForFunction(() => document.body.dataset.overlayReady === 'true')
  }

  const click = async (label, x, y, expected) => {
    await page.evaluate(() => { delete document.body.dataset.overlayHit })
    await page.mouse.click(x, y)
    const actual = await page.evaluate(() => ({ target: document.body.dataset.overlayHit, trusted: document.body.dataset.overlayTrusted }))
    rows.push({ which: label, ...actual })
    assert.deepEqual(actual, { target: expected, trusted: 'true' }, label)
  }

  for (const variant of ['standalone', 'empty-array', 'empty-fragment']) {
    await open(variant)
    await click(`${variant}: a sibling behind a renderer-only overlay receives the click`, 84, 46, 'sibling')
  }

  await open('surfaces')
  await click('a native layout wrapper can receive the click', 84, 46, 'DIV')
  await click('an authored transparent child does not take the click', 84, 126, 'DIV')
  await click('a foreground sibling remains above the overlay', 84, 206, 'foreground')
  await click('a direct page child receives the click', 244, 46, 'direct')
  await click('a wrapped page child receives the click', 244, 126, 'wrapped')
  await click('a caller-owned HTML canvas receives the click', 244, 206, 'page-canvas')

  await open('inherited-none')
  await click('an outer pointer setting disables a direct child', 244, 46, 'page-background')
  await click('an outer pointer setting disables a wrapped child', 244, 126, 'page-background')
  await click('a child can opt in beneath an outer pointer setting', 404, 46, 'explicit-child')

  await open('dynamic')
  await click('a component rendering nothing leaves the renderer transparent', 84, 46, 'sibling')
  await page.click('[data-advance-overlay]')
  const directText = 'Direct canvas text'
  await page.waitForFunction(text => document.body.textContent.includes(text), {}, directText)
  const textBounds = await page.evaluate(text => {
    const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      if (node.textContent !== text) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const { left, right, top, height } = range.getBoundingClientRect()
      return { start: left + 0.5, end: right - 0.5, y: top + height / 2 }
    }
    throw new Error('The direct text node is missing')
  }, directText)
  await click('the wrapper receives clicks when it displays direct text', (textBounds.start + textBounds.end) / 2, textBounds.y, 'DIV')
  await page.mouse.move(textBounds.start, textBounds.y)
  await page.mouse.down()
  await page.mouse.move(textBounds.end, textBounds.y, { steps: 8 })
  await page.mouse.up()
  const selectedText = await page.evaluate(() => window.getSelection()?.toString())
  rows.push({ which: 'direct text selection', selectedText })
  assert.equal(selectedText, directText, 'Direct text must support ordinary pointer selection')
  await page.click('[data-advance-overlay]')
  await page.waitForSelector('#inserted-child')
  await click('an inserted native control receives the click', 244, 46, 'inserted-child')
  await page.click('[data-advance-overlay]')
  await page.waitForSelector('#inserted-child', { hidden: true })
  await click('removing native content restores renderer-only click-through', 84, 46, 'sibling')

  await open('none')
  await click('author pointer-events none passes through the whole wrapper', 84, 46, 'sibling')
  await click('a child without an override inherits author pointer-events none', 244, 46, 'page-background')
  await click('a child can explicitly opt in beneath author pointer-events none', 404, 46, 'explicit-child')

  await open('auto')
  await click('inline pointer-events auto keeps a renderer-only wrapper solid', 84, 46, 'DIV')

  await open('css-auto')
  await click('an authored CSS rule keeps a renderer-only wrapper solid', 84, 46, 'DIV')

  await open('scene')
  await click('scene mode gives clear canvas space to the scene', 84, 46, 'CANVAS')
}
