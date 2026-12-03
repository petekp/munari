export function collectManualTouch(readMobileState, nextStage, endpoint) {
  const scroller = document.getElementById('scroller')
  const probe = window.touchProbe
  if (!scroller || !probe?.original) return
  const setting = probe.original.closest('.setting')
  const lastCard = [...scroller.querySelectorAll('.row')].at(-1)
  const banner = document.createElement('aside')
  Object.assign(banner.style, {
    position: 'fixed', left: '8px', bottom: 'max(8px, env(safe-area-inset-bottom))',
    width: 'min(79vw, 360px)', padding: '10px', zIndex: '100000',
    borderRadius: '8px', color: '#182132', background: '#fff',
    font: '600 15px/1.3 system-ui', pointerEvents: 'none',
  })
  banner.setAttribute('aria-live', 'polite')
  document.body.append(banner)
  const say = text => { banner.textContent = text }
  say('1 of 3. Tap the “Keep this setting” checkbox.')

  const samples = []
  const checkpoints = {}
  const movement = { forwardPx: 0, reversePx: 0, minTop: Infinity, maxTop: 0 }
  const gaps = { frames: 0, over50Ms: 0, longestMs: 0, hidden: false }
  let stage = 'tap'
  let checkboxPointer = null
  let activationTouchAt = null
  let routeTouches = 0
  let fingers = 0
  let lastTop = 0
  let lastRawTop = 0
  let lastMotionAt = 0
  let lastFrame = null
  let lastSampleAt = -Infinity
  let revision = 0

  function visibleListBounds() {
    const box = scroller.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = viewport?.offsetTop ?? 0
    return { top: Math.max(box.top, top), bottom: Math.min(box.bottom, top + (viewport?.height ?? innerHeight)) }
  }

  function readSample(now) {
    const state = readMobileState()
    const { top, bottom } = visibleListBounds()
    const videos = {}
    const scene = {}
    const native = {}
    for (const [row, visit] of probe.halfVisible) {
      const video = probe.videos.get(row)
      const count = probe.media.get(row)
      if (!video?.isConnected || !count) continue
      const record = [count, visit]
      if (probe.scene.has(row)) scene[row] = record
      else {
        const rect = video.getBoundingClientRect()
        const visible = rect.width > 0 && rect.height > 0 && rect.bottom > top && rect.top < bottom
        if (!visible || getComputedStyle(video).visibility !== 'visible') continue
        native[row] = record
      }
      videos[row] = record
    }
    return { at: now, scrollTop: state.scrollTop, videos, native, scene, sceneRows: state.scene }
  }

  function save(finished) {
    const navigation = performance.getEntriesByType('navigation')[0]
    const state = readMobileState()
    const body = JSON.stringify({
      revision: ++revision, finished, stage,
      context: {
        secure: isSecureContext, protocol: location.protocol, webgpu: Boolean(navigator.gpu),
        nativeCapture: state.nativeCapture, videoFrameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
      },
      navigation: navigation ? {
        responseStart: navigation.responseStart, responseEnd: navigation.responseEnd,
        domInteractive: navigation.domInteractive, domContentLoadedAt: navigation.domContentLoadedEventEnd,
        loadAt: navigation.loadEventEnd, transferSize: navigation.transferSize,
      } : null,
      tap: { touchAt: checkpoints.tap.touchAt, firstUsableAt: probe.firstUsableAt, input: probe.firstInput,
        retained: Boolean(checkpoints.tap && state.checked && state.sameInput) },
      routeTouches,
      viewport: state.viewport, rendererAt: state.rendererAt, firstSceneAt: state.firstSceneAt,
      engine: state.engine, fallbackAdapter: state.fallbackAdapter,
      checkpoints, movement, gaps, samples,
    })
    async function send() {
      if (finished) say('Saving your results…')
      try {
        const response = await fetch(endpoint, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
        if (!response.ok) throw new Error('Save failed')
        if (finished) say('Done. Your touch results are saved.')
      } catch {
        if (!finished) return
        say('Your results couldn’t be saved. ')
        const retry = document.createElement('button')
        retry.type = 'button'
        retry.textContent = 'Try saving again'
        retry.style.pointerEvents = 'auto'
        retry.addEventListener('click', send, { once: true })
        banner.append(retry)
      }
    }
    void send()
  }

  window.addEventListener('pointerdown', event => {
    if (stage !== 'tap' || !event.isTrusted) return
    const touchOnSetting = event.pointerType === 'touch' && event.isPrimary && setting?.contains(event.target)
    checkboxPointer = touchOnSetting ? { id: event.pointerId, at: performance.now() } : null
  }, true)
  window.addEventListener('pointercancel', () => { checkboxPointer = null }, true)
  window.addEventListener('click', event => {
    if (!checkboxPointer || !event.isTrusted || !setting?.contains(event.target)) return
    if (event.pointerType !== 'touch' || event.pointerId !== checkboxPointer.id) return
    activationTouchAt = checkboxPointer.at
    checkboxPointer = null
    setTimeout(() => { activationTouchAt = null }, 0)
  }, true)

  const markMotion = () => { lastMotionAt = performance.now() }
  window.addEventListener('touchstart', event => {
    if (!event.isTrusted) return
    fingers = event.touches.length
    if (stage !== 'tap' && stage !== 'finished' && fingers === 1) routeTouches++
    markMotion()
  }, { passive: true, capture: true })
  const finishTouch = event => {
    if (!event.isTrusted) return
    fingers = event.touches.length
    markMotion()
  }
  window.addEventListener('touchend', finishTouch, { passive: true, capture: true })
  window.addEventListener('touchcancel', finishTouch, { passive: true, capture: true })
  window.addEventListener('resize', markMotion)
  window.visualViewport?.addEventListener('resize', markMotion)
  window.visualViewport?.addEventListener('scroll', markMotion)
  document.addEventListener('visibilitychange', () => {
    if (stage !== 'tap' && document.visibilityState !== 'visible') gaps.hidden = true
    markMotion()
  })

  probe.original.addEventListener('input', event => {
    if (stage !== 'tap' || !event.isTrusted || !probe.original.checked) return
    stage = nextStage(stage, { checked: true })
    const now = performance.now()
    checkpoints.tap = { at: now, touchAt: activationTouchAt, eventAt: event.timeStamp,
      scrollTop: scroller.scrollTop, viewport: readMobileState().viewport }
    lastTop = scroller.scrollTop
    lastRawTop = lastTop
    movement.minTop = lastTop
    lastMotionAt = now
    say('2 of 3. Checkbox checked. Scroll to the bottom of the list, to Card 18.')
    save(false)
    requestAnimationFrame(tick)
  })

  function recordMotion(now, rawTop) {
    const scrollMax = scroller.scrollHeight - scroller.clientHeight
    const top = Math.max(0, Math.min(scrollMax, rawTop))
    const delta = top - lastTop
    if (Math.abs(rawTop - lastRawTop) > .01) lastMotionAt = now
    lastRawTop = rawTop
    if (Math.abs(delta) > .01) {
      if (delta > 0) movement.forwardPx += delta
      else movement.reversePx -= delta
    }
    movement.minTop = Math.min(movement.minTop, top)
    movement.maxTop = Math.max(movement.maxTop, top)
    lastTop = top
    if (lastFrame !== null && !checkpoints.return) {
      const gap = now - lastFrame
      gaps.frames++
      gaps.longestMs = Math.max(gap, gaps.longestMs)
      if (gap > 50) gaps.over50Ms++
    }
    lastFrame = now
    if (now - lastSampleAt >= 50 && samples.length < 1800) {
      samples.push(readSample(now))
      lastSampleAt = now
    }
    return top
  }

  function tick(now) {
    const rawTop = scroller.scrollTop
    const top = recordMotion(now, rawTop)
    const last = lastCard?.getBoundingClientRect()
    const bounds = visibleListBounds()
    const atTop = Math.abs(rawTop) <= 4
    const settled = document.visibilityState === 'visible' && fingers === 0 && now - lastMotionAt >= 400
    const next = nextStage(stage, {
      lastCardVisible: Boolean(routeTouches && last && top > 0 && last.bottom > bounds.top && last.bottom <= bounds.bottom + 6),
      atTop, settled,
    })
    if (next === 'return' && stage === 'last-card') {
      stage = next
      checkpoints.lastCard = { at: now, scrollTop: top }
      say('3 of 3. Last card reached. Scroll back to the checkbox and stop.')
      save(false)
    } else if (next === 'finished' && !checkpoints.return) {
      checkpoints.return = { at: now, scrollTop: top }
      checkpoints.finalStart = readSample(now)
      say('Back at the checkbox. Wait here a moment.')
    }
    if (checkpoints.return && (!atTop || !settled || lastMotionAt > checkpoints.return.at)) {
      delete checkpoints.return
      delete checkpoints.finalStart
      say('3 of 3. Scroll back to the checkbox and stop.')
    }
    if (checkpoints.return && now - checkpoints.return.at >= 350) {
      checkpoints.finalEnd = readSample(now)
      stage = 'finished'
      save(true)
      return
    }
    requestAnimationFrame(tick)
  }
}
