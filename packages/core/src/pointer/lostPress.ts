// Lost press — says that the page may never hear the release of a press that
// is down.
//
// The law: a press ends when the window loses focus or the page is hidden.
// The release can then land in another window or tab, and no pointer event
// reports it.
//
// The fault: the /gpu gate listened only for pointercancel, which Chrome does
// not send here. After a tab switch during a mouse press, the content kept
// `data-active`, the canvas took every pointer event on the page, and the next
// click on a page control reached nobody (Chrome 159 on the M2, 2026-12-23).
//
// Ownership: each caller cancels its own presses. Both bindings' relays and the
// native rig (nativeRoute.ts) listen through this.

/** Calls `lost` when `doc`'s window loses focus or its page is hidden, until the returned function is called. */
export function onPressLost(lost: () => void, doc: Document = document): () => void {
  const view = doc.defaultView
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') lost()
  }
  view?.addEventListener('blur', lost)
  doc.addEventListener('visibilitychange', onVisibility)
  return () => {
    view?.removeEventListener('blur', lost)
    doc.removeEventListener('visibilitychange', onVisibility)
  }
}
