// Outer-chrome spike, layer A — a card's outline and outer shadow, captured
// through a padded host on both engines, shown back at the card's own place.
//
// The runner screenshots the card's ink box on the page, then asks this page
// to capture it and show the capture where the card was, and screenshots the
// same box again. A capture that holds the page's ink shows the same pixels.
// Throwaway: this directory lives only on the outer-chrome-spike branch.
import { snapdom } from '@zumer/snapdom'

const CASES: Record<string, { css: string; extent: number }> = {
  inset: { css: 'outline: 1px solid #333; outline-offset: -1px;', extent: 0 },
  'round-plain': { css: 'border-radius: 12px;', extent: 0 },
  'round-plain-padded': { css: 'border-radius: 12px;', extent: 8 },
  'outline-solid': { css: 'outline: 1px solid #333;', extent: 1 },
  'outline-offset-round': { css: 'outline: 2px solid #0a64ff; outline-offset: 3px; border-radius: 12px;', extent: 5 },
  'outline-dashed': { css: 'outline: 2px dashed #333; outline-offset: 1px;', extent: 3 },
  'outline-auto': { css: 'outline: auto 1px #0a64ff; outline-offset: 1px; border-radius: 6px;', extent: 6 },
  'shadow-two': { css: 'border-radius: 12px; box-shadow: 0 6px 18px -12px rgba(0,0,0,.45), 0 1px 2px rgba(0,0,0,.2);', extent: 24 },
  'shadow-24': { css: 'border-radius: 16px; box-shadow: 0 0 24px rgba(0,0,0,.35);', extent: 36 },
  both: { css: 'border-radius: 12px; outline: 1px solid #333; box-shadow: 0 8px 20px rgba(0,0,0,.3);', extent: 40 },
}

const params = new URLSearchParams(location.search)
const name = params.get('case') ?? 'both'
const spec = CASES[name]
if (!spec) throw new Error(`unknown case ${name}`)
const left = Number(params.get('left') ?? '80')
const top = Number(params.get('top') ?? '80')

const card = document.createElement('div')
card.className = 'card'
card.style.cssText = `left:${left}px;top:${top}px;${spec.css}`
card.innerHTML = '<h2>Quarterly report</h2><p>Revenue rose four percent while costs held flat. The board meets on Thursday.</p>'
document.body.append(card)

const dpr = devicePixelRatio
// Whole CSS pixels that are also whole device pixels: snapDOM rounds a
// fractional laid-out length (platform.md #28), and the box inside the
// padded raster must start on a texel.
let pad = Math.ceil(spec.extent)
while (spec.extent > 0 && !Number.isInteger(pad * dpr)) pad++

function placeCanvas(canvas: HTMLCanvasElement): void {
  canvas.style.cssText = `position:absolute;left:${left - pad}px;top:${top - pad}px;width:${320 + 2 * pad}px;height:${200 + 2 * pad}px;`
}

function makeHost(): HTMLDivElement {
  const host = document.createElement('div')
  host.style.cssText = `position:relative;box-sizing:content-box;width:320px;height:200px;padding:${pad}px;`
  return host
}

async function captureNative(): Promise<number> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((320 + 2 * pad) * dpr)
  canvas.height = Math.round((200 + 2 * pad) * dpr)
  placeCanvas(canvas)
  canvas.setAttribute('content', 'drawable')
  ;(canvas as any).layoutSubtree = true
  const host = makeHost()
  host.setAttribute('drawable', '')
  card.style.left = '0'
  card.style.top = '0'
  card.style.position = 'relative'
  host.append(card)
  canvas.append(host)
  document.body.append(canvas)
  const ctx = canvas.getContext('2d') as any
  return new Promise((resolve, reject) => {
    canvas.onpaint = () => {
      try {
        const t0 = performance.now()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawElementImage(host, 0, 0)
        resolve(performance.now() - t0)
      } catch (error) {
        reject(error)
      }
    }
    ;(canvas as any).requestPaint?.()
  })
}

async function captureSnapdom(): Promise<number> {
  const host = makeHost()
  host.style.position = 'absolute'
  host.style.left = `${left - pad}px`
  host.style.top = `${top - pad}px`
  card.style.left = `${pad}px`
  card.style.top = `${pad}px`
  host.append(card)
  document.body.append(host)
  const t0 = performance.now()
  const capture = await snapdom(host, { embedFonts: false, outerShadows: false, reconcile: true })
  const image = new Image()
  image.src = capture.toRaw()
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((320 + 2 * pad) * dpr)
  canvas.height = Math.round((200 + 2 * pad) * dpr)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const ms = performance.now() - t0
  placeCanvas(canvas)
  host.style.visibility = 'hidden'
  document.body.append(canvas)
  return ms
}

Object.assign(window, {
  spike: {
    pad,
    inkBox: () => ({ x: left - pad, y: top - pad, width: 320 + 2 * pad, height: 200 + 2 * pad }),
    capture: (engine: string) => (engine === 'snapdom' ? captureSnapdom() : captureNative()),
  },
})
