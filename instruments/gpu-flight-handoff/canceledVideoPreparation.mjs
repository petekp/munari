import assert from 'node:assert/strict'

async function holdFirstDecodedImage(page) {
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    const revoke = URL.revokeObjectURL
    let firstUrl
    const { promise, resolve } = Promise.withResolvers()
    const hold = {
      decoded: false,
      revoked: false,
      release: resolve,
      restore() {
        HTMLImageElement.prototype.decode = decode
        URL.revokeObjectURL = revoke
      },
    }
    HTMLImageElement.prototype.decode = async function () {
      if (firstUrl || !this.src.startsWith('blob:')) return decode.call(this)
      firstUrl = this.src
      await decode.call(this)
      hold.decoded = this.naturalWidth > 0 && this.naturalHeight > 0
      await promise
    }
    URL.revokeObjectURL = function (url) {
      revoke.call(this, url)
      if (url === firstUrl) hold.revoked = true
    }
    window.videoDecodeHold = hold
    window.noteEdits = []
    window.originalNote.addEventListener('input', event => window.noteEdits.push(event.isTrusted))
  })
}

async function stepPageFrames(page) {
  const frames = await page.evaluate(async () => {
    const proof = window.handoffInputProof
    const frames = []
    for (let index = 0; index < 3; index++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      frames.push(proof.step().stepped)
    }
    return frames
  })
  assert.deepEqual(frames, [true, true, true], 'The real compositor must step after cancellation')
}

async function expectUninterruptedPage(page, value) {
  const state = await page.evaluate(() => {
    const note = window.originalNote
    const rect = note.getBoundingClientRect()
    const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    const proof = window.handoffInputProof
    return {
      pageInput: document.getElementById('note') === note && target === note,
      focused: document.activeElement === note,
      value: note.value,
      sceneReceipts: proof.presentations.filter(presentation => presentation === 'scene').length,
      sources: proof.sources(),
    }
  })
  assert.deepEqual(state, { pageInput: true, focused: true, value, sceneReceipts: 0, sources: 0 })
}

async function expectOriginalEdit(page, value) {
  const result = await page.evaluate(() => {
    const note = window.originalNote
    return {
      original: document.getElementById('note') === note,
      focused: document.activeElement === note,
      value: note.value,
      edits: window.noteEdits.splice(0),
    }
  })
  assert.equal(result.original, true)
  assert.equal(result.focused, true)
  assert.equal(result.value, value)
  assert.ok(result.edits.length > 0 && result.edits.every(Boolean), 'The original field must receive trusted browser edits')
}

export async function checkCanceledVideoPreparation(page, { request, stepUntilPresented }) {
  await holdFirstDecodedImage(page)
  try {
    await page.click('#note')
    await request(page, true)
    await page.waitForFunction(() => window.videoDecodeHold.decoded, { timeout: 8_000 })
    await expectUninterruptedPage(page, 'Retain this note')
    await page.keyboard.press('End')
    await page.keyboard.type(' edited')
    await expectOriginalEdit(page, 'Retain this note edited')

    await request(page, false)
    await stepPageFrames(page)
    await expectUninterruptedPage(page, 'Retain this note edited')
    await page.evaluate(() => window.videoDecodeHold.release())
    await page.waitForFunction(() => window.videoDecodeHold.revoked, { timeout: 8_000 })
    await stepPageFrames(page)
    await expectUninterruptedPage(page, 'Retain this note edited')
  } finally {
    await page.evaluate(() => {
      window.videoDecodeHold.release()
      window.videoDecodeHold.restore()
    })
  }

  await request(page, true)
  await stepUntilPresented(page, 'scene')
  const receipt = await page.evaluate(() => {
    const note = window.originalNote
    return {
      sceneReceipts: window.handoffInputProof.presentations.filter(presentation => presentation === 'scene').length,
      sameFocusedInput: document.getElementById('note') === note && document.activeElement === note,
      value: note.value,
    }
  })
  assert.deepEqual(receipt, { sceneReceipts: 1, sameFocusedInput: true, value: 'Retain this note edited' })
  await page.keyboard.press('End')
  await page.keyboard.type(' again')
  await expectOriginalEdit(page, 'Retain this note edited again')
  await request(page, false)
  await stepUntilPresented(page, 'page')
  const sources = await page.evaluate(() => window.handoffInputProof.sources())
  assert.equal(sources, 0, 'The completed round trip must release its capture source')
}
