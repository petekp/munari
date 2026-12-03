import { afterEachRender } from '../../canvasPixels'
import type { GpuRenderer, SurfaceStatus } from '@petepetrash/munari/gpu'

type Stage = 'waiting' | 'pace' | 'pixels' | 'touch' | 'done' | 'failed'
interface RowSample {
  row: number
  id: number | null
  code: number | null
  frames: number
  scene: boolean
}
interface Picture {
  at: number
  stage: Stage
  top: number
  rows: RowSample[]
}
interface Options {
  count: number
  kind: string
  frozenControl: boolean
  engine: string
}

function required<T>(element: T | null): T {
  if (!element) throw Error('Missing video test element')
  return element
}

const sampleInterval = 160
const legDuration = 2600

// The white and black end cells belong to the encoded movie. The cyan and
// magenta cells belong to the shader. A blank output satisfies neither.
function readCard(sample: (x: number, y: number) => Uint8ClampedArray, box: DOMRect, row: number) {
  const at = (x: number, y: number) => sample(box.left + box.width * x, box.top + box.height * y)
  let id = 0
  for (let bit = 0; bit < 4; bit++) {
    const [r = 0, g = 0, b = 0, a = 0] = at((bit + 0.5) / 4, 0.9)
    if (a < 210 || b < 200 || Math.abs(r - g) < 140) return { id: null, code: null }
    if (r > g) id += 2 ** bit
  }
  if (id !== row + 1) return { id, code: null }
  const cells = Array.from({ length: 8 }, (_, i) => {
    const [r = 0, g = 0, b = 0, a = 0] = at((i + 0.5) / 8, 0.08)
    if (a < 210) return null
    if (Math.min(r, g, b) >= 180) return 1
    return Math.max(r, g, b) <= 68 ? 0 : null
  })
  if (cells[0] !== 1 || cells[7] !== 0 || cells.includes(null)) return { id, code: null }
  return { id, code: cells.slice(1, 7).reduce<number>((n, bit, i) => n + (bit ?? 0) * 2 ** i, 0) }
}

export function measureTrip(options: Options) {
  const sourceFrames = Array<number>(options.count).fill(0)
  const statuses = Array<SurfaceStatus | null>(options.count).fill(null)
  const frames: [number, number, Stage, number][] = []
  const images: Picture[] = []
  const events: { name: string; at: number }[] = []
  const errors: string[] = []
  const trip = crypto.randomUUID()
  const context = {
    secure: isSecureContext,
    webgpu: Boolean(navigator.gpu),
    nativeCapture: 'drawElementImage' in CanvasRenderingContext2D.prototype,
    browser: navigator.userAgent,
    screen: [innerWidth, innerHeight, devicePixelRatio],
  }
  const prompt = required(document.getElementById('prompt'))
  const play = required(document.querySelector<HTMLButtonElement>('#play'))
  const say = (message: string) => {
    prompt.textContent = message
  }
  const offscreen = document.createElement('canvas')
  const reader = offscreen.getContext('2d', { willReadFrequently: true })
  let renderer: GpuRenderer | undefined
  let detach: (() => void) | undefined
  let stage: Stage = 'waiting'
  let legsAt = 0
  let lastImage = -Infinity
  let ready = false
  let bottom = false
  let touchCount = 0
  let fingers = 0
  let quietAt = performance.now()
  let lastTop = 0
  let seq = 0
  let retry: (() => Promise<void>) | undefined
  let sampledOut = false
  const mark = (name: string) => events.push({ name, at: performance.now() })
  function save(name: string, finished = false) {
    mark(name)
    const body = JSON.stringify({
      trip,
      seq: ++seq,
      name,
      finished,
      options,
      context,
      frames,
      images,
      events,
      errors,
      sampledOut,
      statuses,
      touchCount,
      sourceFrames,
      fallback: renderer?.isFallbackAdapter ?? null,
      gpuErrors: renderer ? [...renderer.validationErrors].map(String) : [],
    })
    const send = async () => {
      try {
        const response = await fetch('./result', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
        if (!response.ok) throw Error('Save failed')
        if (finished && stage === 'done') say('Done. Your scrolling and video results are saved.')
      } catch {
        if (!finished) return
        say('Saving failed. Your results are still here.')
        play.textContent = 'Retry save'
        play.hidden = false
        retry = send
      }
    }
    void send()
  }
  play.onclick = () => {
    play.hidden = true
    if (retry) {
      void retry()
      return
    }
    for (const video of document.querySelectorAll('video')) void video.play().catch(() => {})
  }
  function picture(canvas: HTMLCanvasElement, list: HTMLElement): RowSample[] {
    if (!reader) return []
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return []
    const listRect = list.getBoundingClientRect()
    const viewport = window.visualViewport
    const viewportTop = viewport?.offsetTop ?? 0
    const viewportLeft = viewport?.offsetLeft ?? 0
    const top = Math.max(listRect.top, rect.top, viewportTop)
    const bottom = Math.min(listRect.bottom, rect.bottom, viewportTop + (viewport?.height ?? innerHeight))
    const left = Math.max(listRect.left, rect.left, viewportLeft)
    const right = Math.min(listRect.right, rect.right, viewportLeft + (viewport?.width ?? innerWidth))
    const width = 192
    const height = Math.max(1, Math.round((rect.height / rect.width) * width))
    if (offscreen.width !== width) offscreen.width = width
    if (offscreen.height !== height) offscreen.height = height
    reader.clearRect(0, 0, width, height)
    reader.drawImage(canvas, 0, 0, width, height)
    const buffer = reader.getImageData(0, 0, width, height).data
    const pixel = (x: number, y: number) => {
      const px = Math.min(width - 1, Math.max(0, Math.floor(((x - rect.left) / rect.width) * width)))
      const py = Math.min(height - 1, Math.max(0, Math.floor(((y - rect.top) / rect.height) * height)))
      const i = 4 * (py * width + px)
      return buffer.subarray(i, i + 4)
    }
    return Array.from(document.querySelectorAll('.effect')).flatMap((element, row) => {
      const box = element.getBoundingClientRect()
      const pair = element.parentElement?.getBoundingClientRect()
      if (!pair || pair.top < top || pair.bottom > bottom || pair.left < left || pair.right > right) return []
      const { id, code } = readCard(pixel, box, row)
      return [{ row, id, code, frames: sourceFrames[row] ?? 0, scene: statuses[row]?.presentation === 'scene' }]
    })
  }
  function onReady(value: GpuRenderer) {
    renderer = value
    const canvas = required(document.querySelector<HTMLCanvasElement>('#root > div > canvas'))
    const list = required(document.getElementById('list'))
    detach = afterEachRender(value, () => {
      const now = performance.now()
      if (stage === 'pace' || now - lastImage < sampleInterval || stage === 'done' || stage === 'failed') return
      lastImage = now
      try {
        const rows = picture(canvas, list)
        if (images.length < 2400) images.push({ at: now, stage, top: list.scrollTop, rows })
        else sampledOut = true
        if (rows.filter((r) => r.scene && r.code !== null && r.frames > 0).length >= 2) ready = true
      } catch (e) {
        if (!errors.includes(String(e))) errors.push(String(e))
      }
    })
  }
  const touch = (event: TouchEvent) => {
    if (!event.isTrusted) return
    fingers = event.touches.length
    quietAt = performance.now()
    if (stage === 'touch') {
      mark(event.type)
      if (event.type === 'touchstart') touchCount++
    }
  }
  for (const type of ['touchstart', 'touchend', 'touchcancel'] as const)
    document.addEventListener(type, touch, { passive: true, capture: true })
  document.addEventListener('visibilitychange', () => {
    mark(document.visibilityState)
    quietAt = performance.now()
  })
  const moved = () => {
    quietAt = performance.now()
  }
  window.visualViewport?.addEventListener('resize', moved)
  window.visualViewport?.addEventListener('scroll', moved)
  window.addEventListener('error', (event) => {
    if (event.message) errors.push(event.message)
  })
  window.addEventListener('unhandledrejection', (event) => {
    errors.push(String(event.reason))
  })
  const opened = performance.now()
  save('opened')

  function waitForVideo(now: number) {
    if (ready && document.visibilityState === 'visible') {
      stage = 'pace'
      legsAt = now
      play.hidden = true
      say('Watch for a moment. The page will scroll down and back twice, then ask you to swipe.')
      save('effects-ready')
    } else if (now - opened > 45000 && document.visibilityState === 'visible') {
      stage = 'failed'
      say('The phone did not show two verified video effects. The test has recorded what loaded.')
      save('effects-unverified', true)
      detach?.()
    } else if (now - opened > 2500 && !ready) {
      play.hidden = false
      say('Preparing the amber video effects. If the originals are still, tap Play videos.')
    }
  }

  function touchTrip(now: number, top: number, max: number) {
    if (!bottom && touchCount && max > 0 && top >= max - 4) {
      bottom = true
      say('Card 8 reached. Scroll back to Card 1 and stop.')
      save('touch-bottom')
    }
    const settled = document.visibilityState === 'visible' && !fingers && now - quietAt >= 700
    if (bottom && Math.abs(top) <= 3 && settled) {
      stage = 'done'
      say('Saving your results…')
      save('touch-complete', true)
      detach?.()
    }
  }

  function tick(now: number) {
    const list = document.getElementById('list')
    if (!list) {
      requestAnimationFrame(tick)
      return
    }
    const top = list.scrollTop
    const max = list.scrollHeight - list.clientHeight
    if (top !== lastTop) quietAt = now
    lastTop = top
    if (stage === 'waiting') {
      waitForVideo(now)
    } else {
      if (frames.length < 18000) frames.push([Math.round(now * 10) / 10, top, stage, fingers])
      else sampledOut = true
      if (stage === 'touch') {
        touchTrip(now, top, max)
      } else {
        const elapsed = now - legsAt
        if (elapsed >= 2 * legDuration) {
          list.scrollTop = 0
          stage = stage === 'pace' ? 'pixels' : 'touch'
          legsAt = now
          save(stage === 'pixels' ? 'pace-complete' : 'automatic-complete')
          if (stage === 'touch') say('Your turn. Swipe to the bottom, to Card 8. Use as many swipes as you need.')
        } else {
          const position = elapsed <= legDuration ? elapsed / legDuration : 2 - elapsed / legDuration
          list.scrollTop = Math.round(position * max)
        }
      }
    }
    if (!['done', 'failed'].includes(stage)) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return {
    sourceFrames,
    statuses,
    onReady,
    onLoss(reason: string) {
      errors.push('Renderer lost: ' + reason)
    },
  }
}
