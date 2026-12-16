// Live node recheck — asks Surface.HTML to place its live node again when
// focus or the selection moves.
//
// What `sourceNeedsLiveNode` reads changes without mutating the content, so
// nothing already watching the subtree hears it.
//
// Coalesced to a frame, deliberately. `focusout` fires while the document
// still answers `<body>`, so an immediate answer would park the swap
// between two controls of the same source and move the node twice for one
// keystroke — with the caret it exists to protect riding along. A frame
// later the focus has landed, and a caret reaching the texture one frame
// after it reaches the page is a frame nobody can see.

import { useEffect, type RefObject } from 'react'

export function useLiveNodeRecheck(page: HTMLElement | null, moveRef: RefObject<() => void>) {
  useEffect(() => {
    if (!page) return
    const doc = page.ownerDocument
    const subscriptions = new AbortController()
    let queued = 0
    const recheck = () => {
      if (queued) return
      queued = requestAnimationFrame(() => {
        queued = 0
        moveRef.current()
      })
    }
    for (const event of ['focusin', 'focusout', 'selectionchange'] as const)
      doc.addEventListener(event, recheck, { capture: true, signal: subscriptions.signal })
    return () => {
      if (queued) cancelAnimationFrame(queued)
      subscriptions.abort()
    }
  }, [page, moveRef])
}
