// Screencast check observers — forward the real Chrome calls the recording check judges.
// Their oracles query Chrome while the page is alive; the check owns the verdicts.
import assert from 'node:assert/strict'

// These observers forward the actual calls. Their oracles query Chrome while the
// page is alive; detaching a session or reading a local disposed flag is insufficient.
export function observeHandles(page) {
  const original = page.evaluateHandle.bind(page)
  const evaluate = page.evaluate.bind(page)
  const handles = []
  const messages = []
  const clients = new Map()
  const observeClient = client => {
    if (clients.has(client)) return
    const send = client.send.bind(client)
    clients.set(client, send)
    client.send = async (...args) => {
      const observation = args[0] === 'Runtime.releaseObject' ? handles.find(handle => handle.objectId === args[1].objectId) : undefined
      if (observation === undefined || observation.released) return send(...args)
      const properties = await send('Runtime.getProperties', { objectId: observation.objectId, ownProperties: true, accessorPropertiesOnly: true })
      assert.ok(Array.isArray(properties.result), 'The remote object must exist before its actual release request')
      observation.beforeRelease = true
      const response = await send(...args)
      await assert.rejects(
        () => send('Runtime.getProperties', { objectId: observation.objectId, ownProperties: true, accessorPropertiesOnly: true }),
        /Could not find object|Invalid remote object id|Cannot find object/,
        'Chrome must reject the released remote object while its execution context remains alive',
      )
      observation.released = true
      return response
    }
  }
  const retain = handle => {
    const objectId = handle.remoteObject().objectId
    if (objectId) {
      const observation = { objectId, beforeRelease: false, released: false, disposedLocal: false }
      handles.push(observation)
      observeClient(handle.client)
      const dispose = handle.dispose.bind(handle)
      const evaluateHandle = handle.evaluateHandle.bind(handle)
      handle.evaluateHandle = async (...args) => retain(await evaluateHandle(...args))
      handle.dispose = async () => {
        try { return await dispose() } finally { observation.disposedLocal = handle.disposed }
      }
    }
    return handle
  }
  page.evaluateHandle = async (...args) => retain(await original(...args))
  page.evaluate = async (...args) => {
    const images = args.slice(1).find(argument => Array.isArray(argument) && argument.length > 0 && argument.every(image => Number.isInteger(image?.index) && Number.isFinite(image?.t) && image?.data))
    if (images !== undefined) messages.push({ indices: images.map(image => image.index), payloadBytes: images.reduce((bytes, image) => bytes + Buffer.byteLength(image.data), 0) })
    return evaluate(...args)
  }
  return {
    handles,
    messages,
    restore() {
      page.evaluateHandle = original
      page.evaluate = evaluate
      for (const [client, send] of clients) client.send = send
    },
    assertReleasedSince(start, minimum) {
      const owned = handles.slice(start)
      assert.ok(owned.length >= minimum, `Expected at least ${minimum} real browser objects, observed ${owned.length}`)
      assert.ok(owned.every(handle => handle.beforeRelease && handle.released && handle.disposedLocal), 'Every observed remote object must be released, and its local handle disposed')
      return owned.length
    },
  }
}

export function observeSessions(page, detachFirst = false) {
  const original = page.createCDPSession.bind(page)
  const sessions = []
  page.createCDPSession = async () => {
    const session = await original()
    const observation = {
      session,
      received: 0,
      acknowledged: 0,
      pending: 0,
      stopCommands: 0,
      stopping: false,
      stopReturned: false,
      duringStop: 0,
      afterStop: 0,
      acknowledgementFailures: [],
    }
    const delivered = () => {
      observation.received++
      if (observation.stopping) observation.duringStop++
      if (observation.stopReturned) observation.afterStop++
    }
    session.on('Page.screencastFrame', delivered)
    observation.baseline = session.listenerCount('Page.screencastFrame')
    const send = session.send.bind(session)
    session.send = async (...args) => {
      const acknowledgement = args[0] === 'Page.screencastFrameAck'
      const stop = args[0] === 'Page.stopScreencast'
      if (acknowledgement) observation.pending++
      if (stop) {
        observation.stopCommands++
        observation.stopping = true
      }
      try {
        const response = await send(...args)
        if (acknowledgement) observation.acknowledged++
        return response
      } catch (error) {
        if (acknowledgement) observation.acknowledgementFailures.push(String(error))
        throw error
      } finally {
        if (acknowledgement) observation.pending--
        if (stop) {
          observation.stopping = false
          observation.stopReturned = true
        }
      }
    }
    sessions.push(observation)
    if (detachFirst && sessions.length === 1) await session.detach()
    return session
  }
  return {
    sessions,
    restore() { page.createCDPSession = original },
    assertClosed(observation, capture = null) {
      assert.equal(observation.session.listenerCount('Page.screencastFrame'), observation.baseline, 'The owned listener must be removed from the actual retained session')
      assert.equal(observation.session.detached, true)
      assert.equal(observation.pending, 0, 'No actual acknowledgement may remain pending')
      if (capture) {
        assert.equal(capture.diagnostics.received, observation.received)
        assert.equal(capture.diagnostics.acknowledged, observation.acknowledged)
        assert.equal(capture.diagnostics.pendingAcknowledgements, 0)
        assert.equal(capture.diagnostics.sessionId, observation.session.id())
        assert.equal(observation.acknowledged, observation.received)
        assert.deepEqual(observation.acknowledgementFailures, [])
        assert.equal(observation.stopCommands, 1)
      }
    },
  }
}

export async function waitForImages(observation, minimum = 3) {
  const end = Date.now() + 5000
  while (observation.received < minimum) {
    if (Date.now() >= end) throw new Error(`Actual Chrome acquisition did not deliver ${minimum} images; received ${observation.received}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}
