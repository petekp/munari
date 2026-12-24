// Lost press — tells a pointer gate that the page may never hear the release
// of a press that is down.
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
// Ownership: each caller cancels its own presses. The native rig is in the
// kernel and listens for itself (nativeRoute.ts).

/** Calls `lost` when the window loses focus or the page is hidden, until the returned function is called. */
export function onPressLost(lost: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') lost()
  }
  window.addEventListener('blur', lost)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    window.removeEventListener('blur', lost)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
