// Held draw check — reads heldDraw.tsx's evidence for one backend and judges it.
//
// The law: a draw the canvas holds back while a changed material builds shows
// the old source, so it issues no frame or presentation receipt; the new
// source's receipts come with its first draw (heldDraw.tsx says why).
//
// Ownership: heldDraw.tsx makes the draws and records them; run.mjs owns the
// browser and collects the verdicts.

import assert from 'node:assert/strict'

/** The reason the held-draw case failed on `backend`, or null when it passed. */
export async function heldDrawProblem(browser, url, backend) {
  const page = await browser.newPage()
  const problems = []
  page.on('pageerror', error => problems.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text())
  })
  try {
    await page.setViewport({ width: 256, height: 256, deviceScaleFactor: 1 })
    await page.goto(`${url}held-draw.html?backend=${backend}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__heldDraw?.result().complete === true, { timeout: 20_000 })
    const evidence = await page.evaluate(() => window.__heldDraw.result())
    const shows = ([red, green, blue], [r, g, b]) => Math.max(Math.abs(red - r), Math.abs(green - g), Math.abs(blue - b)) <= 1
    const oldFrames = evidence.samples.filter(sample => shows(sample.pixel, [0, 255, 0])).map(sample => sample.frame)
    const newFrames = evidence.samples.filter(sample => shows(sample.pixel, [0, 0, 255])).map(sample => sample.frame)
    const otherFrames = evidence.samples.filter(sample => !oldFrames.includes(sample.frame) && !newFrames.includes(sample.frame))
    const armedReceipts = evidence.frameReceipts.filter(receipt => receipt.frame > 0)
    const receiptsWhileOld = [...armedReceipts, ...evidence.presentations].filter(receipt => oldFrames.includes(receipt.frame))
    console.log(`frame-surface [${backend}]: held draw frames showing the old source [${oldFrames.join(', ')}], the new source from ${newFrames[0] ?? 'never'}; frame receipts ${JSON.stringify(armedReceipts)}; presentations at frames [${evidence.presentations.map(({ frame }) => frame).join(', ')}]`)
    assert.deepEqual(problems, [])
    assert.equal(evidence.backend, backend)
    assert.ok(oldFrames.length > 0 && oldFrames[0] === 1, 'the first draw after the swap must be held with the old look, or this case observed no held draw')
    assert.deepEqual(otherFrames, [], 'every draw must show the old source or the new one')
    assert.deepEqual(receiptsWhileOld, [], 'a held draw issued a receipt')
    assert.deepEqual(armedReceipts, [{ frame: newFrames[0], sourceId: evidence.newSource.sourceId, generation: evidence.newSource.generation }])
    assert.equal(evidence.presentations.length, 1)
    assert.equal(evidence.presentations[0].frame, newFrames[0])
    assert.deepEqual(evidence.presentations[0].receipt.frame, evidence.newSource)
    return null
  } catch (error) {
    return error.message
  } finally {
    await page.close()
  }
}
