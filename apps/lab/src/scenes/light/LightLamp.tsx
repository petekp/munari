// Lamp — one draggable light whose shadows fall from the page content:
// the headline's glyphs.
//
// The headline retains its native layout and selection. The GPU supplies its
// 3D and shader word treatments, plus light and shadow. A multiply canvas
// darkens the page, and a fixed normal-blend canvas renders the bulb.
// The light lives in viewport space, so it stays where you
// leave it while the page scrolls under it and every section is lit by the
// same fixture.
//
// The multiply canvas is a band two viewports tall that scrolls WITH the
// page, re-seated once the viewport nears its edge. A fixed canvas repainted
// from requestAnimationFrame runs a frame behind compositor-thread
// scrolling, and the shadows visibly slid off their casters on a brisk
// scroll (Pete, 2026-09-05). Inside the scroll flow the mask stays
// registered; only the light's direction can lag, which is invisible.
//
// Fault: the first build tied the light to the masthead's box, so the
// sections below scrolled through a light the visitor could not reach
// (Pete, 2026-09-05). The mask stays anchored to the page; only the light
// is fixed.
//
// Ownership: this component owns the light's position,
// the lighting canvases, and the draw loop. lightHeadlineTreatments owns the
// word renderer. lightInkMask.ts owns reading the headline
// into a mask; lightShadowMaterial.ts owns the shadow shader; lightBulb.ts owns
// the bulb model. The caller renders the content through `children` and
// attaches the refs it is handed.

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useLatest } from '../../lib/useLatest'
import { DirectRenderPipeline, WebGPURenderer } from 'three/webgpu'
import { takeRendererFrames, waitForDrawPipelines, type RendererFrames } from '@petepetrash/munari/advanced'
import type { LightLampProps } from './lightLampContent'
import { DemoOverlay } from '../../components/DemoHost'
import { maskTexture, setLightInkMask, setLightFrame } from './lightShadowMaterial'
import { LIGHT_HEIGHT } from './lightLaw'
import { buildInkMask, type InkMask } from './lightInkMask'
import { useLightReducedMotion } from './lightMotion'
import { useLightDrag } from './lightDrag'
import { advanceHeadlineSelection, useHeadlineSelection, type LightSelectionState } from './lightSelection'
import { createLightDisplay } from './lightDisplay'
import { createHeadlineTreatments } from './lightHeadlineTreatments'
import { useRendererReplacement } from '../../lib/rendererReplacement'
import { clampToViewport, createLampDrift, initialLightPosition, type Point } from './lightLampPosition'
import { createLightState } from './lightLampState'
import { seatShadowBand, shadowBandHeight } from './lightLampBand'
import { lightLampRestClock } from './lightLampRest'
import { useLightBulbCanvas } from './lightBulbCanvas'

// Raising selected type lengthens its shadow on the page (decision #50).
const SELECTED_TYPE_LIFT = 64

export function LightLamp({ pageRef, innerRef, children, effectsEnabled, onReady }: LightLampProps) {
  const reportReady = useEffectEvent(onReady)
  const host = useRef<HTMLDivElement>(null)
  const bulbHost = useRef<HTMLDivElement>(null)
  const masthead = useRef<HTMLElement>(null)
  const fixture = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const lineOne = useRef<HTMLSpanElement>(null)
  const lineTwo = useRef<HTMLSpanElement>(null)
  const lineThree = useRef<HTMLSpanElement>(null)
  const state = useMemo(createLightState, [])
  const [degraded, setDegraded] = useState(false)
  const [bulbless, setBulbless] = useState(false)
  // The shadow, bulb and headline renderers restart together: a GPU process
  // crash loses all three, and the shadow effect creates the headline.
  const { generation, lost } = useRendererReplacement()
  const movedByUser = useRef(false)
  const markLightMoved = useCallback(() => {
    movedByUser.current = true
  }, [])
  const [lightHeight, setLightHeight] = useState(LIGHT_HEIGHT)
  const lightHeightRef = useRef(lightHeight)
  const reducedMotion = useLightReducedMotion()
  const reducedMotionRef = useLatest(reducedMotion)

  // The light's position lives in refs: it moves every drift frame and every
  // pointermove of a drag, and neither needs a React render to reach the
  // shader or the fixture's transform. Viewport coordinates.
  const anchor = useRef<Point>({ x: 720, y: 300 })
  const placed = useRef(false)
  const dragging = useRef(false)
  const drift = useMemo(createLampDrift, [])

  const selection = useMemo<LightSelectionState>(
    () => ({ rects: [], target: 0, amount: 0, time: 0 }),
    [],
  )

  const currentLight = useCallback((): Point => {
    if (dragging.current || reducedMotionRef.current) return anchor.current
    const offset = drift.offset()
    return clampToViewport({ x: anchor.current.x + offset.x, y: anchor.current.y + offset.y }, pageRef.current)
  }, [pageRef, drift, reducedMotionRef])

  const seatBand = useCallback((box: HTMLDivElement, page: HTMLDivElement, innerRect: DOMRect) => seatShadowBand(box, page, innerRect, state.height), [state])

  const redraw = useCallback(() => {
    const inner = innerRef.current
    const page = pageRef.current
    const box = host.current
    const element = fixture.current
    if (!inner || !page || !box) return
    const light = currentLight()
    const viewport = page.getBoundingClientRect()
    if (element) element.style.transform = `translate(${light.x}px, ${light.y}px)`
    const innerRect = inner.getBoundingClientRect()
    // Everything the shader sees is in the band's own pixels, so the band
    // and the page it scrolls with can never disagree.
    const origin = seatBand(box, page, innerRect)
    const material = state.shadow.mesh.material
    material.values.frameOrigin.value.set(origin.left, origin.top)
    setLightFrame(material, state.width, state.height, light.x + viewport.left - origin.left, light.y + viewport.top - origin.top, lightHeightRef.current)
    const ink = state.shadow.ink
    const glyphScale = ink?.scale ?? 1
    setLightInkMask(material, ink?.texture ?? null, ink ? { x: innerRect.left - origin.left + ink.mask.rect.x, y: innerRect.top - origin.top + ink.mask.rect.y, width: ink.mask.rect.width, height: ink.mask.rect.height } : null, glyphScale)
    advanceHeadlineSelection(selection, reducedMotionRef.current, performance.now())
    material.values.selectionLift.value = SELECTED_TYPE_LIFT*selection.amount
    material.values.selectionCount.value = selection.amount ? selection.rects.length : 0
    selection.rects.forEach((rect,index) => material.values.selection[index]!.set(
      innerRect.left-origin.left+rect.x, innerRect.top-origin.top+rect.y, rect.width, rect.height,
    ))
    const bulb = state.bulb.bulb
    if (bulb && placed.current) {
      const now = drift.now()
      const dt = state.bulb.lastFrame ? (now - state.bulb.lastFrame) / 1000 : 0
      state.bulb.lastFrame = now
      // World space is CSS px with y up; the shader and DOM use y down.
      bulb.update(light.x, page.clientHeight - light.y, dt, reducedMotionRef.current && !dragging.current, page.clientHeight, lightHeightRef.current)
    }
    state.draw()
  }, [state, innerRef, pageRef, currentLight, seatBand, selection, drift, reducedMotionRef])

  useEffect(() => {
    lightHeightRef.current = lightHeight
    redraw()
  }, [lightHeight, redraw])

  // Multiply canvas: created outside React (a lost renderer leaves the page unlit);
  // passive effect so `pageRef` from the parent has attached before init starts.
  useEffect(() => {
    const box = host.current
    const page = pageRef.current
    if (!box || !page || !effectsEnabled) return
    const canvas = document.createElement('canvas')
    canvas.className = 'light-canvas'
    box.append(canvas)
    let renderer: WebGPURenderer
    try {
      renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, depth: false })
    } catch {
      canvas.remove()
      setDegraded(true)
      reportReady('native')
      return
    }
    // Converts each fragment as it lands on the canvas, as WebGL did (decisions.md #72).
    const pipeline = new DirectRenderPipeline(renderer)
    const wait = waitForDrawPipelines(renderer, () => redraw())
    const pass = state.shadow
    let display: ReturnType<typeof createLightDisplay> | null = null
    let headline: ReturnType<typeof createHeadlineTreatments> = null
    state.width = 0
    state.height = 0
    renderer.setClearColor(0xffffff, 1)

    let raf = 0, openingFrame = 0, complete = false, headlineReady = false
    const ready = () => document.fonts.status === 'loaded' && headlineReady &&
      wait.building() === 0 && (state.bulb.failed ||
        (!!state.bulb.renderer && !!state.bulb.backdrop?.ready() && state.bulb.wait?.building() === 0))
    const checkOpening = () => {
      if (complete || openingFrame || !ready()) return
      openingFrame = requestAnimationFrame(() => {
        openingFrame = 0
        if (!ready()) return
        complete = true
        reportReady('enhanced')
        // The covered page needs no drift frames before this.
        if (!reducedMotionRef.current) start()
      })
    }
    let frames: RendererFrames | null = null
    const draw = () => {
      if (!display) return
      frames?.step()
      const drew = display.draw(wait, pass.scene, pass.camera)
      headlineReady = headline?.render(reducedMotionRef.current) ?? true
      // The bulb samples the light canvas once, after every draw this task
      // makes and in the same frame, only if this frame drew it.
      if (drew && !state.bulb.queued) {
        state.bulb.queued = true
        queueMicrotask(() => {
          state.bulb.queued = false
          const { pipeline: bulbPipeline, frames: bulbFrames, wait: bulbWait } = state.bulb
          if (!bulbPipeline || !bulbWait) {
            display?.copyInto(null)
            checkOpening()
            return
          }
          state.bulb.updateViewport?.()
          const lacksLight = display?.copyInto(state.bulb.backdrop) ?? false
          bulbFrames?.step()
          state.bulb.drew = bulbWait.draw(() => bulbPipeline.render(state.bulb.scene, state.bulb.camera))
          // Under reduced motion no frame loop runs, so a backdrop that missed
          // this draw would keep its white placeholder until the next input.
          if (lacksLight && state.bulb.drew && bulbWait.building() === 0) requestAnimationFrame(() => redraw())
          checkOpening()
        })
      }
    }
    const frame = (time?: number) => {
      drift.frame(time)
      raf = requestAnimationFrame(frame)
      redraw()
    }
    const start = () => {
      if (raf || !complete || !lightLampRestClock.active()) return
      frame()
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }
    // The loop runs while the rest clock is active. At rest, one last draw
    // at the clock's final time leaves the bulb where the drift stopped.
    const followRestClock = () => {
      if (reducedMotionRef.current) return
      if (lightLampRestClock.active()) {
        start()
        return
      }
      if (!raf) return
      stop()
      drift.frame()
      redraw()
      state.bulb.lastFrame = 0
    }
    const stopFollowing = lightLampRestClock.subscribe(followRestClock)
    // Scrolling moves the page under the light, and no loop redraws it at rest.
    const redrawOnScroll = () => {
      if (!raf && !reducedMotionRef.current) redraw()
    }

    let viewportHeight = 0
    let bandHeight = 0
    const resize = () => {
      const width = Math.max(1, page.clientWidth)
      const viewHeight = Math.max(1, page.clientHeight)
      const inner = innerRef.current
      let height = shadowBandHeight(viewHeight, inner ? inner.offsetTop + inner.offsetHeight : viewHeight)
      if (width === state.width && viewHeight === viewportHeight && height === bandHeight && renderer.getPixelRatio() === window.devicePixelRatio) return
      viewportHeight = viewHeight
      bandHeight = height
      renderer.setPixelRatio(window.devicePixelRatio)
      renderer.setSize(width, height, false)
      const gl = renderer.getContext()
      // Chrome can clamp a large drawing buffer without changing canvas.width.
      // Reduce the offscreen band, retaining density and viewport coverage.
      // Only the WebGL 2 fallback has a drawing buffer to read.
      if (gl instanceof WebGL2RenderingContext && (gl.drawingBufferWidth < canvas.width || gl.drawingBufferHeight < canvas.height)) {
        const pixels = gl.drawingBufferWidth * gl.drawingBufferHeight
        height = Math.max(viewHeight, Math.floor(pixels / (canvas.width * window.devicePixelRatio)))
        renderer.setSize(width, height, false)
      }
      state.width = width
      state.height = height
      box.style.height = `${height}px`
      state.bulb.updateViewport?.()
      anchor.current = clampToViewport(anchor.current, page)
      redraw()
    }
    const observer = new ResizeObserver(resize)
    // A lost device or context never draws again on either backend. The
    // page stays unlit until a replacement starts (rendererReplacement.ts).
    let cancelled = false
    const report = renderer.onDeviceLost
    renderer.onDeviceLost = (info) => {
      report.call(renderer, info)
      if (cancelled) return
      setDegraded(true)
      state.stop()
      lost(generation)
    }
    const headlineLost = () => {
      if (!cancelled) lost(generation)
    }
    const init = renderer.init()
    void init.then(
      () => {
        if (cancelled) return
        setDegraded(false)
        display = createLightDisplay(renderer, pipeline, pass.mesh.material)
        frames = takeRendererFrames(renderer)
        headline = title.current ? createHeadlineTreatments(title.current,pass.mesh.material,redraw,page,headlineLost) : null
        state.draw = draw
        state.start = start
        state.stop = stop
        // `device-pixel-content-box` tracks exact backing-store DPR; WebKit
        // throws from `observe` when passed that box, so fall back to default.
        try { observer.observe(page,{box:'device-pixel-content-box'}) }
        catch { observer.observe(page) }
        if (innerRef.current) observer.observe(innerRef.current)
        resize()
        page.addEventListener('scroll', redrawOnScroll, { passive: true })
        // Other components can start a font load after our mask is complete.
        // A reduced-motion page needs that completion to wake its readiness check.
        document.fonts.addEventListener('loadingdone', redraw)
        document.fonts.addEventListener('loadingerror', redraw)
      },
      () => {
        if (cancelled) return
        canvas.remove()
        setDegraded(true)
        reportReady('native')
      },
    )

    return () => {
      cancelled = true
      stopFollowing()
      page.removeEventListener('scroll', redrawOnScroll)
      document.fonts.removeEventListener('loadingdone', redraw)
      document.fonts.removeEventListener('loadingerror', redraw)
      cancelAnimationFrame(openingFrame)
      state.stop()
      observer.disconnect()
      renderer.onDeviceLost = report
      state.draw = () => {}
      state.start = () => {}
      state.stop = () => {}
      wait.dispose()
      display?.dispose()
      headline?.dispose()
      pass.ink?.texture.dispose()
      pass.ink = null
      pipeline.dispose()
      frames?.release()
      // dispose() skips the backend while init is pending, so wait for it. After
      // a failed init, dispose() re-awaits the rejected init without handling it,
      // so a renderer that never started is left alone.
      void init.then(() => { void renderer.dispose() }, () => {})
      canvas.remove()
      box.style.height = ''
      box.style.top = ''
    }
  }, [state, pageRef, innerRef, redraw, effectsEnabled, generation, lost, drift, reducedMotionRef])

  useLightBulbCanvas({ bulbHost, pageRef, degraded, effectsEnabled, state, redraw, generation, lost, setBulbless })

  useEffect(() => () => {
    state.shadow.mesh.geometry.dispose()
    state.shadow.mesh.material.dispose()
  }, [state])

  // Marks the page while the shader draws its light.
  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    if (degraded || !effectsEnabled) delete page.dataset.lit
    else page.dataset.lit = 'true'
    return () => {
      delete page.dataset.lit
    }
  }, [pageRef, degraded, effectsEnabled])

  useHeadlineSelection(title, innerRef, selection, redraw)

  // Read the headline after fonts settle and when its layout changes;
  // the first placement leaves room for the bulb above the type. A renderer
  // restart (`generation`) rebuilds it: the shadow effect's cleanup releases
  // the ink mask.
  useEffect(() => {
    if (!effectsEnabled) return
    let alive = true
    const build = () => {
      if (!alive) return
      const inner = innerRef.current
      const lines = [lineOne.current, lineTwo.current, lineThree.current].filter((line) => line !== null)
      const previous = state.shadow.ink
      let mask: InkMask | null = null
      if (inner && lines.length === 3) {
        mask = buildInkMask(inner, lines, previous?.mask)
      }
      if (mask !== previous?.mask) {
        previous?.texture.dispose()
        state.shadow.ink = mask ? { mask, texture: maskTexture(mask), scale: Math.min(1, parseFloat(getComputedStyle(lines[0]!).fontSize) / 150) } : null
      }
      if ((!placed.current || !movedByUser.current) && masthead.current) {
        placed.current = true
        anchor.current = initialLightPosition(lines.length === 3 ? lines[0] : null, masthead.current, pageRef.current)
        drift.restart()
      }
      redraw()
    }
    build()
    void document.fonts.ready.then(build)
    const observer = new ResizeObserver(build)
    if (masthead.current) observer.observe(masthead.current)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [state, innerRef, pageRef, redraw, effectsEnabled, generation, drift])

  // The drift loop runs while motion is allowed. Under reduced motion the
  // light holds still and the page redraws only on scroll and drag.
  useEffect(() => {
    if (degraded || !effectsEnabled) return
    const page = pageRef.current
    if (reducedMotion) {
      state.stop()
      redraw()
      page?.addEventListener('scroll', redraw, { passive: true })
      return () => page?.removeEventListener('scroll', redraw)
    }
    state.start()
    return () => state.stop()
  }, [state, reducedMotion, degraded, redraw, pageRef, effectsEnabled])

  useLightDrag({ viewport: pageRef, fixture, dragging, anchor, drift, reducedMotion: reducedMotionRef, currentLight, redraw, setDragged: markLightMoved })

  return (
    <>
      <div ref={host} className="light-host" aria-hidden="true" data-degraded={degraded || undefined} />
      <DemoOverlay>
      <div ref={bulbHost} className="light-scene" aria-hidden="true" data-degraded={degraded || undefined} />
      <button
        type="button"
        ref={fixture}
        className="light-handle"
        hidden={!effectsEnabled}
        aria-label="Move the light. Use arrow keys to change its position."
        onKeyDown={event => {
          if (event.altKey || event.ctrlKey || event.metaKey) return
          const dx = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0
          const dy = event.key === 'ArrowUp' ? -16 : event.key === 'ArrowDown' ? 16 : 0
          if (dx === 0 && dy === 0) return
          event.preventDefault()
          const point = currentLight()
          anchor.current = clampToViewport({ x: point.x + dx, y: point.y + dy }, pageRef.current)
          drift.restart()
          markLightMoved()
          redraw()
        }}
        data-degraded={degraded || undefined}
        data-bulbless={bulbless || undefined}
      >
        <span className="light-handle-mark" aria-hidden="true" />
      </button>
      </DemoOverlay>
      {children({ mastheadRef: masthead, headingRef: title, lineRefs: [lineOne, lineTwo, lineThree],
        lightHeight, onLightHeight: setLightHeight, degraded: degraded || !effectsEnabled })}
    </>
  )
}
