export function readMobileState() {
  const probe = window.touchProbe
  const root = document.getElementById('scroller')
  const rows = [...root.querySelectorAll('.row')]
  const firstRow = rows[0]
  const firstPageSlot = firstRow.querySelector(':scope > [data-gpu-page-slot]')
  const captureCanvas = probe.original.closest('canvas')
  const visibleVideoRows = []
  const visible = rows.flatMap((element, index) => {
    const rect = element.getBoundingClientRect()
    const visibleHeight = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0)
    if (probe.videos.has(index) && visibleHeight / rect.height >= .5) visibleVideoRows.push(index)
    return rect.top < innerHeight && rect.bottom > 0 ? [index] : []
  })
  const values = Object.fromEntries(probe.media)
  return {
    now: performance.timeOrigin + performance.now(),
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    scrollTop: root.scrollTop,
    scrollHeight: root.scrollHeight,
    checkboxFocused: document.activeElement === probe.original,
    firstCard: {
      bottomInViewport: firstRow.getBoundingClientRect().bottom - root.getBoundingClientRect().top,
      inScene: probe.scene.has(0),
      firstReceiptAt: probe.firstCardSceneAt,
      inputInCapture: captureCanvas !== null,
      inputOnPage: firstPageSlot?.contains(probe.original) === true && captureCanvas === null,
    },
    scene: visible.filter(index => probe.scene.has(index)),
    media: Object.fromEntries(visible.filter(index => values[index] > 0).map(index => [index, values[index]])),
    visibleVideo: {
      count: visibleVideoRows.length,
      decodable: visibleVideoRows.filter(index => probe.videos.get(index).readyState >= HTMLMediaElement.HAVE_CURRENT_DATA).length,
      presented: visibleVideoRows.filter(index => values[index] > 0).length,
    },
    firstUsableAt: probe.firstUsableAt,
    firstInput: probe.firstInput,
    rendererAt: probe.rendererAt,
    fallbackAdapter: probe.fallbackAdapter ?? null,
    firstSceneAt: probe.firstSceneAt,
    engine: probe.engine ?? null,
    nativeCapture: 'drawElementImage' in CanvasRenderingContext2D.prototype,
    nativeLazyMedia: 'loading' in HTMLMediaElement.prototype,
    checked: probe.original.checked,
    sameInput: document.getElementById('first-tap') === probe.original,
    navigationOrigin: performance.timeOrigin,
  }
}

export function readVideoArrival() {
  return [...window.touchProbe.firstVisibility].map(([row, visit]) => {
    const presentedInVisit = visit.frameAt !== null && (visit.leftAt === null || visit.frameAt <= visit.leftAt)
    return {
      row,
      enteredAtMs: visit.enteredAt,
      firstFrameWhileVisibleMs: presentedInVisit ? visit.frameAt - visit.enteredAt : null,
      leftBeforeFrame: visit.leftAt !== null && !presentedInVisit,
      stillWaitingAtObservation: visit.leftAt === null && !presentedInVisit,
    }
  })
}
