// Site opening — one reveal after the first page has drawn its composition.
// The native cover precedes the app bundle and stays outside the captured
// content. A page in the top window reveals the site itself; a framed demo
// marks its document ready and tells the page that frames it, which reveals
// the frame then. The frame's load event came 0.4-0.6 s in, while scenes
// were still building for 1.6-3.3 s (m2, 2026-11-26).
//
// A document is ready only once its text has its faces. index.html preloads
// only the faces every first paint uses, so a scene's own faces start when its
// text first lays out. Under font-display: block that text is invisible and
// laid out in the fallback's metrics until its face arrives, so a reveal
// before then would show blank text that then reflows.
import { useEffect, useEffectEvent, type RefObject } from 'react'

const PAGE_READY_MESSAGE = 'munari-lab:page-ready'

export function revealSite() {
  const root = document.documentElement
  const cover = document.getElementById('site-opening')
  if (!cover || !root.hasAttribute('data-opening') || root.dataset.opening === 'revealing') return
  document.getElementById('root')?.removeAttribute('inert')
  root.dataset.opening = 'revealing'
  // A reveal before the first paint can start no fade: 6 of 29 loads of the
  // home page with cached files (m5, 2026-12-27). Reduced motion never does.
  const fade = cover.getAnimations().map((animation) => animation.finished)
  void Promise.allSettled(fade).then(() => { cover.remove(); delete root.dataset.opening })
}

/**
 * Reveal this document's scene, recording on `data-scene-reveal` whether it
 * loaded or reached its late notice first. Checks read it, since both reveal
 * the page (gate:no-gpu). A scene with no <Loading> leaves it unset.
 */
export function revealScene(cause: 'loaded' | 'late') {
  const root = document.documentElement
  if (root.dataset.sceneReveal === undefined) root.dataset.sceneReveal = cause
  announcePageReady()
}

/** Mark this document ready once its fonts have loaded and drawn, and reveal it. */
export function announcePageReady() {
  void document.fonts.ready.then(() => requestAnimationFrame(markPageReady))
}

function markPageReady() {
  document.documentElement.dataset.pageReady = 'true'
  if (window.parent === window) revealSite()
  else window.parent.postMessage(PAGE_READY_MESSAGE, location.origin)
}

/** Call `onReady` one frame after this document's fonts have loaded. */
export function useReadyAfterFonts(onReady?: () => void) {
  useEffect(() => {
    let alive = true
    const ready = document.fonts?.ready ?? Promise.resolve()
    void ready.then(() => {
      if (alive) requestAnimationFrame(() => onReady?.())
    })
    return () => {
      alive = false
    }
  }, [onReady])
}

/** Run `ready` each time the page in `frame` announces it is ready. */
export function useFramePageReady(frame: RefObject<HTMLIFrameElement | null>, ready: () => void) {
  const onReady = useEffectEvent(ready)
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const fromFrame = event.origin === location.origin && event.data === PAGE_READY_MESSAGE && event.source === frame.current?.contentWindow
      if (fromFrame) onReady()
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [frame])
}
