// Page-side readers for the refraction-arriving gate. Each runs inside the page
// through `page.evaluate`, so each is self-contained.

// Where the sheet is drawn and where the arriving page lands. A missing
// holder throws, so a renamed marker fails here.
export const holderBox = () => {
  const holder = document.querySelector('.refraction-holder')
  if (!holder) throw new Error('the refraction scene has no .refraction-holder')
  const r = holder.getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

// A screenshot of the holder, reduced to what the clauses compare: the mean
// luminance of a coarse and a fine grid, the pixels of the arriving
// document's footer clock, and how far any pixel strays from the first one.
export const reduceInPage = async ({ b64, clockBox }) => {
  const img = new Image()
  img.src = `data:image/png;base64,${b64}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const context = canvas.getContext('2d')
  context.drawImage(img, 0, 0)
  const { data, width: w, height: h } = context.getImageData(0, 0, canvas.width, canvas.height)
  const N = 12
  const cell = new Array(N * N).fill(0)
  const count = new Array(N * N).fill(0)
  // A second, finer grid. The 12x12 signature above has pinned deltas on
  // it and must not move; the crossfade clause needs cells small enough
  // that a paragraph and its margin land in different ones.
  const F = 40
  const G = 30
  const fine = new Array(F * G).fill(0)
  const fineCount = new Array(F * G).fill(0)
  const clockPixels = []
  let strayed = 0
  for (let i = 0; i < w * h; i++) {
    const lum = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722
    const col = i % w
    const row = Math.floor(i / w)
    for (let c = 0; c < 3; c++) strayed = Math.max(strayed, Math.abs(data[i * 4 + c] - data[c]))
    if (clockBox && col >= clockBox.left && col < clockBox.right && row >= clockBox.top && row < clockBox.bottom) {
      clockPixels.push(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    }
    const k = Math.floor((row / h) * N) * N + Math.floor((col / w) * N)
    cell[k] += lum
    count[k]++
    const fk = Math.floor((row / h) * G) * F + Math.floor((col / w) * F)
    fine[fk] += lum
    fineCount[fk]++
  }
  return {
    w,
    h,
    strayed,
    clockPixels,
    sig: cell.map((v, i) => v / (count[i] || 1)),
    fine: fine.map((v, i) => v / (fineCount[i] || 1)),
  }
}

// The arriving document's footer, in holder pixels. While the arriving
// document is a capture its own box is parked at the canvas origin, so the
// footer's offset within that box is where it lands on the sheet at the end
// of the crossing, where the sheet shows it unscaled.
export const clockRegion = () => {
  const doc = document.querySelector('.refraction-doc[data-doc="II"]')
  const clock = doc?.querySelector('.refraction-tick')
  if (!doc || !clock) throw new Error('arriving clock is missing from the capture source')
  const docRect = doc.getBoundingClientRect()
  // Footer bounds stay fixed when the digits change width.
  const footRect = clock.closest('.refraction-foot').getBoundingClientRect()
  return {
    text: clock.textContent,
    box: {
      left: Math.max(0, Math.floor(footRect.left - docRect.left)),
      right: Math.min(docRect.width, Math.ceil(footRect.right - docRect.left)),
      top: Math.max(0, Math.floor(footRect.top - docRect.top)),
      bottom: Math.min(docRect.height, Math.ceil(footRect.bottom - docRect.top)),
    },
  }
}

export const plantBeacon = () => {
  const doc = document.querySelector('.refraction-doc[data-doc="II"]')
  if (!doc) throw new Error('the arriving document is missing from the capture source')
  const style = document.createElement('style')
  style.textContent = '@keyframes gate-beacon { from { background: #000 } to { background: #fff } }'
  const beacon = document.createElement('div')
  style.dataset.gateBeacon = ''
  beacon.dataset.gateBeacon = ''
  beacon.style.cssText = 'position:absolute;left:0;top:0;width:60px;height:40px;animation:gate-beacon 1s linear infinite'
  doc.style.position = 'relative'
  doc.append(style, beacon)
}

// The beacon keeps animating in the arriving document, which the later clauses sample.
export const removeBeacon = () => {
  const planted = document.querySelectorAll('[data-gate-beacon]')
  if (planted.length !== 2) throw new Error(`found ${planted.length} beacon elements, not 2`)
  for (const node of planted) node.remove()
}

// Counts the paints each capture canvas takes, installed before the page's
// scripts run. A paint the HTML-in-canvas engine takes is one
// `drawElementImage` call on its canvas that returns, so the count names a
// source by the document it parks. The paint registry lists sources by
// creation order only.
export const installPaintLedger = () => {
  const paints = new WeakMap()
  const proto = CanvasRenderingContext2D.prototype
  const draw = proto.drawElementImage
  if (!draw) return
  proto.drawElementImage = function (...args) {
    const result = draw.apply(this, args)
    paints.set(this.canvas, (paints.get(this.canvas) ?? 0) + 1)
    return result
  }
  window.__gatePaints = (canvas) => paints.get(canvas) ?? 0
}

export const arrivingPaints = () => {
  const canvas = document.querySelector('.refraction-doc[data-doc="II"]')?.closest('canvas')
  if (!canvas) throw new Error('the arriving document is not parked in a capture canvas')
  if (!window.__gatePaints) throw new Error('the paint ledger was not installed before the page loaded')
  return window.__gatePaints(canvas)
}

// What the browser will let a user do over the sheet. Points are sampled
// across the holder rather than at its centre: a single probe lands in a
// margin often enough to pass a broken landing.
export const carets = () => {
  const holder = document.querySelector('.refraction-holder')
  if (!holder) throw new Error('the refraction scene has no .refraction-holder')
  const r = holder.getBoundingClientRect()
  const docs = new Set()
  let points = 0
  let hits = 0
  for (let fy = 0.12; fy < 0.92; fy += 0.16) {
    for (let fx = 0.06; fx < 0.62; fx += 0.11) {
      points++
      const range = document.caretRangeFromPoint?.(
        Math.round(r.left + r.width * fx),
        Math.round(r.top + r.height * fy),
      )
      const node = range?.startContainer
      const el = node ? (node.nodeType === 1 ? node : node.parentElement) : null
      const doc = el?.closest('[data-doc]')
      if (!doc) continue
      hits++
      docs.add(doc.getAttribute('data-doc'))
    }
  }
  return { points, carets: hits, docs: [...docs].sort() }
}

export const documents = () => [...document.querySelectorAll('.refraction-doc[data-doc]')].map((doc) => doc.getAttribute('data-doc'))
