// The page half of the isolated-field case — one card captured by the snapDOM
// engine with its field in `isolatedTextInputs`, and no scene.
//
// It keeps the picture each key draws and compares it with a full capture of
// the same state. The sizes of the images a capture decodes say what it
// captured: an image as wide as the card is a full capture, and a narrower one
// is the field alone. isolatedFieldCase.mjs presses the keys and judges.
import { captureEngine } from '@petepetrash/munari/advanced'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

// Whole CSS px: a card with a fraction always takes a full capture.
const CARD = { width: 320, height: 160 }

interface Decoded {
  readonly width: number
  /** The paints counted when it decoded. Its own paint comes later. */
  readonly paints: number
}

interface KeyDrawn {
  readonly cardCaptures: number
  readonly fieldCaptures: number
}

interface Difference {
  readonly pixels: number
  readonly levels: number
}

interface IsolatedField {
  readonly ready: () => boolean
  readonly beforeKey: () => void
  /** What was captured to draw the key, once the picture has changed. */
  readonly keyDrawn: () => KeyDrawn | null
  readonly startFullCapture: () => void
  /** How the key's picture differs from the full capture, once that is drawn. */
  readonly againstFullCapture: () => Difference | null
}

declare global {
  interface Window {
    __isolatedField: IsolatedField
  }
}

let decoded: Decoded[] = []
const decode = HTMLImageElement.prototype.decode
HTMLImageElement.prototype.decode = async function () {
  await decode.call(this)
  decoded.push({ width: this.naturalWidth, paints: source.paintCount() })
}

enableSnapdomCapture({ isolatedTextInputs: '#field' })

const card = document.createElement('div')
card.style.cssText = `position: relative; width: ${CARD.width}px; height: ${CARD.height}px; background: rgb(20, 120, 220)`
// The outline is plain and the caret hidden: on CPU storage a field with an
// `auto` outline takes full captures, and a caret blinks between two reads.
card.innerHTML = '<input id="field" type="text" aria-label="field" style="position: absolute; left: 40px; top: 64px; width: 200px; height: 32px; box-sizing: border-box; border: 1px solid #333; background: #fff; color: #000; font: 16px sans-serif; outline: 2px solid #fc0; caret-color: transparent">'
const source = captureEngine().createSource(card, CARD.width, CARD.height, {
  scale: devicePixelRatio,
  onError: (error) => console.error(String(error)),
})
document.body.append(source.host)
source.setHostPainted(true)

// Read through a copy, so reading does not change how the capture's own canvas is stored.
function picture(): Uint8ClampedArray {
  const { width, height } = source.canvas
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('no 2D context')
  context.drawImage(source.canvas, 0, 0)
  return context.getImageData(0, 0, width, height).data
}

function difference(one: Uint8ClampedArray, other: Uint8ClampedArray): Difference {
  if (one.length !== other.length) return { pixels: Math.max(one.length, other.length) / 4, levels: 255 }
  let pixels = 0
  let levels = 0
  for (let i = 0; i < one.length; i += 4) {
    let most = 0
    for (let channel = i; channel < i + 4; channel++) most = Math.max(most, Math.abs((one[channel] ?? 0) - (other[channel] ?? 0)))
    if (most > 0) pixels++
    levels = Math.max(levels, most)
  }
  return { pixels, levels }
}

const isWholeCard = ({ width }: Decoded) => width >= CARD.width
let shown: Uint8ClampedArray = new Uint8ClampedArray()

window.__isolatedField = {
  ready: () => source.paintCount() > 0,
  beforeKey() {
    shown = picture()
    decoded = []
  },
  keyDrawn() {
    const now = picture()
    if (difference(shown, now).pixels === 0) return null
    shown = now
    const cardCaptures = decoded.filter(isWholeCard).length
    return { cardCaptures, fieldCaptures: decoded.length - cardCaptures }
  },
  startFullCapture() {
    decoded = []
    source.repaint({ immediate: true })
  },
  againstFullCapture() {
    const whole = decoded.find(isWholeCard)
    return whole && source.paintCount() > whole.paints ? difference(shown, picture()) : null
  },
}
