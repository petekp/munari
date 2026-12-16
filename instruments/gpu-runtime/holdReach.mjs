// Hold reach — what a visitor reaches of the fidelity form while an
// exclusive ElementSurface holds it and after the release: its text by
// select-all and find, its copy's controls by Tab, and its text in Chrome's
// accessibility tree (decisions.md #125). elementSurfaceHold.mjs asserts the
// first two and records the third.

// The form's field, its note region, its editable block and a margin; a cycle through the page's tab order.
const TAB_PRESSES = 8

/**
 * Tabs through the page from its start and returns the tag of the first
 * element of the copy that takes focus, or null. Every copied element carries
 * `data-api-snapshot`, wherever the engine lays the copy out. A copy is dead,
 * so none of it may take focus.
 */
export async function tabIntoCopy(page) {
  await page.evaluate(() => {
    document.activeElement?.blur()
    window.getSelection()?.removeAllRanges()
  })
  for (let press = 0; press < TAB_PRESSES; press++) {
    await page.keyboard.press('Tab')
    const inCopy = await page.evaluate(() => (document.activeElement?.closest('[data-api-snapshot]') ? document.activeElement.tagName : null))
    if (inCopy) return inCopy
  }
  return null
}

// The fidelity form's one sentence (captureFidelityForm.tsx).
const FORM_SENTENCE = 'We send one letter a month, and nothing else.'

/**
 * How many times a select-all of the page holds the form's sentence, and
 * whether `window.find` reaches it. `window.find` searches the text a
 * selection can reach; it stands in for the browser's find bar, which a
 * script cannot drive. The hidden, inert form counts for neither, so while
 * held only the copy can.
 */
export const sentenceReach = (page) => page.evaluate((sentence) => {
  const selection = window.getSelection()
  selection.selectAllChildren(document.body)
  const selected = selection.toString().split(sentence).length - 1
  selection.removeAllRanges()
  const found = window.find(sentence, true, false, true)
  selection.removeAllRanges()
  return { selected, found }
}, FORM_SENTENCE)

/**
 * How many text nodes of the page's accessibility tree carry the form's
 * sentence. Recorded, not asserted: whether Chrome exposes a canvas's laid-out
 * children to assistive technology is the browser's, and this is its reading.
 */
export async function sentenceInAccessibilityTree(page) {
  const session = await page.createCDPSession()
  try {
    const { nodes } = await session.send('Accessibility.getFullAXTree')
    return nodes.filter((node) => !node.ignored && node.role?.value === 'StaticText' && String(node.name?.value ?? '').includes(FORM_SENTENCE)).length
  } finally {
    await session.detach()
  }
}
