// Film sampler — the page's record of the Genie film window, one row per
// animation frame, plus every attribute change, media event and probe.
//
// The law: each row names its page frame by document.timeline's time, the
// time the page clock's timeOf gives for the frame a recorded image shows, so
// an image is paired with the row of its own frame (filmScorer.mjs). The
// sampler keeps object references so a replacement cannot pass by copying an
// attribute. Until 2026-12-12 rows carried only Date.now(), and film-window
// paired images with them by screencast timestamp within 85 ms (270 ms at 6x
// CPU).
//
// This module owns what the page records; filmScorer.mjs reads it per image,
// filmReceipts.mjs reads the probes, and film-window.mjs owns the verdicts.

/** Installs window.__filmWindowGate for `win`; `holeAtWall` arms the hole-at-wall fault. */
export function installFilmSampler(page, win, holeAtWall) {
  // The recorder keeps object references in the page so a replacement cannot
  // pass by copying an attribute. Attribute mutations catch short freeze and
  // generation states that can begin and end between two animation frames.
  return page.evaluate((win, holeAtWall) => {
    const decoder = document.querySelector('[data-genie-film-role="decoder"]')
    const canvas = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].find(node => !node.closest('[data-munari-snapshot]'))
    if (!(decoder instanceof HTMLVideoElement) || !(canvas instanceof HTMLCanvasElement)) {
      throw new Error('film-window recorder could not find its decoder and canvas')
    }

    const sample = document.createElement('canvas')
    sample.width = 13
    sample.height = 9
    const sampleContext = sample.getContext('2d', { alpha: false, willReadFrequently: true })
    const gate = {
      decoder,
      canvas,
      phase: 'idle',
      stopped: false,
      trace: [],
      changes: [],
      events: [],
      probes: [],
      identityFaults: [],
      lastMediaTime: decoder.currentTime,
      loopSeekPending: false,
      loopWindowUntil: 0,
      source: null,
    }

    const sourcePixels = () => {
      sampleContext.drawImage(canvas, 0, 0, sample.width, sample.height)
      const data = sampleContext.getImageData(0, 0, sample.width, sample.height).data
      const pixels = []
      // Keep the sample away from rounded corners and window chrome.
      for (let y = 2; y <= 6; y++) {
        for (let x = 2; x <= 10; x++) {
          const offset = (y * sample.width + x) * 4
          pixels.push(data[offset], data[offset + 1], data[offset + 2])
        }
      }
      return pixels
    }

    const read = () => {
      const decoders = [...document.querySelectorAll('[data-genie-film-role="decoder"]')]
      const canvases = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].filter(node => !node.closest('[data-munari-snapshot]'))
      const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
      const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
      const rect = canvas.getBoundingClientRect()
      const generation = Number(canvas.dataset.genieFilmGeneration)
      const drawCount = Number(canvas.dataset.genieFilmDrawCount)
      const presentedFrames = Number(canvas.dataset.genieFilmPresentedFrames)
      gate.lastMediaTime = decoder.currentTime
      gate.trace.push({
        t: Date.now(),
        pageTime: performance.now(),
        frameTime: Number(document.timeline.currentTime),
        phase: gate.phase,
        decoderCount: decoders.length,
        canvasCount: canvases.length,
        sameDecoder: decoders[0] === decoder,
        sameCanvas: canvases[0] === canvas,
        sourceId: canvas.dataset.genieFilmSourceId ?? null,
        generation,
        drawCount,
        presentedFrames,
        mediaTime: Number(canvas.dataset.genieFilmMediaTime),
        currentTime: decoder.currentTime,
        readyState: decoder.readyState,
        paused: decoder.paused,
        attached: canvas.dataset.genieFilmAttached === 'true',
        ready: canvas.dataset.genieFilmReady === 'true',
        frozen: canvas.dataset.genieFilmFrozen === 'true',
        error: canvas.dataset.genieFilmError ?? null,
        away: slot?.dataset.away === 'true',
        filled: tile?.dataset.filled === 'true',
        pour: Number.parseFloat(tile?.style.getPropertyValue('--pour') || '0') || 0,
        progress:
          Number.parseFloat(tile?.style.getPropertyValue('--gen-progress') || '0') || 0,
        rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
        sourcePixels: sourcePixels(),
      })
    }

    const attributeNames = [
      'data-genie-film-generation',
      'data-genie-film-frozen',
      'data-genie-film-ready',
      'data-genie-film-draw-count',
    ]
    new MutationObserver((records) => {
      const relevant = records.filter((record) => attributeNames.includes(record.attributeName))
      for (let i = 0; i < relevant.length; i++) {
        const record = relevant[i]
        let next = canvas.getAttribute(record.attributeName)
        for (let j = i + 1; j < relevant.length; j++) {
          if (relevant[j].attributeName === record.attributeName) {
            next = relevant[j].oldValue
            break
          }
        }
        gate.changes.push({
          t: Date.now(),
          phase: gate.phase,
          name: record.attributeName,
          old: record.oldValue,
          next,
        })
      }
    }).observe(canvas, { attributes: true, attributeOldValue: true, attributeFilter: attributeNames })

    const roleIdentity = () => {
      const decoders = [...document.querySelectorAll('[data-genie-film-role="decoder"]')]
      const canvases = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].filter(node => !node.closest('[data-munari-snapshot]'))
      if (
        decoders.length !== 1 ||
        canvases.length !== 1 ||
        decoders[0] !== decoder ||
        canvases[0] !== canvas ||
        !decoder.isConnected ||
        !canvas.isConnected
      ) {
        gate.identityFaults.push({
          t: Date.now(),
          phase: gate.phase,
          decoderCount: decoders.length,
          canvasCount: canvases.length,
          sameDecoder: decoders[0] === decoder,
          sameCanvas: canvases[0] === canvas,
          decoderConnected: decoder.isConnected,
          canvasConnected: canvas.isConnected,
        })
      }
    }
    new MutationObserver(roleIdentity).observe(document.documentElement, { childList: true, subtree: true })

    const mediaEvents = ['seeking', 'seeked', 'pause', 'waiting', 'stalled', 'emptied', 'abort']
    for (const type of mediaEvents) {
      decoder.addEventListener(type, () => {
        const nearLoopStart = decoder.loop && decoder.currentTime < 0.25
        const wasNearLoopEnd = gate.lastMediaTime > decoder.duration - 0.75
        const loopMediaEvent = type === 'seeking' || type === 'seeked' || type === 'waiting'
        const now = Date.now()
        const automaticLoop =
          loopMediaEvent &&
          ((type === 'seeking' && nearLoopStart) ||
            (type === 'waiting' && (nearLoopStart || wasNearLoopEnd)) ||
            (type === 'seeked' && (nearLoopStart || gate.loopSeekPending)) ||
            now <= gate.loopWindowUntil)
        if (type === 'seeking') gate.loopSeekPending = automaticLoop
        if (type === 'seeked') gate.loopSeekPending = false
        if (automaticLoop) gate.loopWindowUntil = now + 1500
        gate.events.push({
          t: now,
          phase: gate.phase,
          type,
          currentTime: decoder.currentTime,
          readyState: decoder.readyState,
          automaticLoop,
        })
      })
    }

    // Genie calls this narrow lab hook at each protocol edge. DOM state still
    // proves what was visible; this tuple proves which upload/draw receipt
    // opened that state gate.
    window.__genieFilmProbe = (event) => {
      const base = {
        seq: gate.probes.length,
        t: Date.now(),
        pageTime: performance.now(),
        phase: gate.phase,
        type: event.type,
        token: event.token,
      }
      if (event.type === 'require') {
        if (gate.source && gate.source !== event.source) {
          gate.identityFaults.push({ t: base.t, phase: base.phase, differentSourceObject: true })
        }
        gate.source ??= event.source
        gate.probes.push({
          ...base,
          direction: event.direction,
          frame: event.frame,
          presentationRevision: event.presentationRevision,
          sourceId: event.source.currentFrame().sourceId,
          sameSourceObject: event.source === gate.source,
          sameSourceCanvas: event.source.canvas === canvas,
          sameCanvas: event.canvas === canvas,
          sameVideo: event.video === decoder,
        })
        return
      }
      if (event.type === 'receipt' || event.type === 'accept' || event.type === 'present') {
        gate.probes.push({ ...base, receipt: event.receipt })
        return
      }
      if (event.type === 'surface') {
        gate.probes.push({ ...base, stage: event.stage })
        return
      }
      if (event.type === 'land' || event.type === 'release') {
        gate.probes.push({ ...base, wall: event.wall, frame: event.frame ?? null })
        return
      }
      if (event.type === 'revoke') {
        gate.probes.push({ ...base, reason: event.reason })
        return
      }
      gate.probes.push({ ...base, frame: event.frame })
    }

    // GENIE_FILM_FAULT=hole-at-wall: the overlay is hidden for the first page
    // frame of minimize:0 whose sample shows the page copy away and the dock
    // not yet filled, so neither presenter shows the film in that one frame.
    // A retried minimize:0 sets gate.hole back to 'armed'.
    const overlay = document.querySelector('.gen-overlay')
    gate.hole = holeAtWall ? 'armed' : 'off'
    const tick = () => {
      if (gate.stopped) return
      read()
      if (gate.hole === 'shown') {
        overlay.style.visibility = ''
        gate.hole = 'done'
      }
      const row = gate.trace.at(-1)
      if (gate.hole === 'armed' && row.phase === 'minimize:0' && row.away && !row.filled) {
        overlay.style.visibility = 'hidden'
        gate.holeFrameTime = row.frameTime
        gate.hole = 'shown'
      }
      requestAnimationFrame(tick)
    }
    window.__filmWindowGate = gate
    requestAnimationFrame(tick)
  }, win, holeAtWall)
}
