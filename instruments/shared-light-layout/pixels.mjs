import { afterEachRender } from '../canvasPixels'

export function visibleParts(list) {
  const bounds = list.getBoundingClientRect()
  const viewport = window.visualViewport
  const vTop = viewport?.offsetTop ?? 0
  const vLeft = viewport?.offsetLeft ?? 0
  const top = Math.max(bounds.top, vTop),
    bottom = Math.min(bounds.bottom, vTop + (viewport?.height ?? innerHeight))
  const left = Math.max(bounds.left, vLeft),
    right = Math.min(bounds.right, vLeft + (viewport?.width ?? innerWidth))
  return [...list.querySelectorAll('[data-part]')].flatMap((element) => {
    const r = element.getBoundingClientRect()
    return r.width > 20 &&
      r.height > 15 &&
      r.top >= top - 0.5 &&
      r.bottom <= bottom + 0.5 &&
      r.left >= left - 0.5 &&
      r.right <= right + 0.5
      ? [
          {
            id: element.dataset.part,
            preset: element.dataset.preset,
            x: r.left,
            y: r.top,
            w: r.width,
            h: r.height,
          },
        ]
      : []
  })
}

export function readLayout(session, requestDraw) {
  const list = document.getElementById('studio-scroll')
  const canvas =
    list.querySelector(':scope > div > canvas') ?? list.parentElement.querySelector(':scope > canvas')
  if (!canvas || !session.renderer) throw Error('Missing material canvas')
  const image = document.createElement('canvas')
  const ctx = image.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('Cannot read composition pixels')
  return new Promise((resolve, reject) => {
    let stop
    const timer = setTimeout(() => {
      stop?.()
      reject(Error('No draw for the requested image'))
    }, 5000)
    stop = afterEachRender(session.renderer, () => {
      stop()
      clearTimeout(timer)
      try {
        const rect = canvas.getBoundingClientRect()
        image.width = Math.round(rect.width)
        image.height = Math.round(rect.height)
        ctx.drawImage(canvas, 0, 0, image.width, image.height)
        const buffer = ctx.getImageData(0, 0, image.width, image.height).data
        const pixel = (x, y) => {
          const col = Math.max(0, Math.min(image.width - 1, Math.round(x - rect.left)))
          const line = Math.max(0, Math.min(image.height - 1, Math.round(y - rect.top)))
          return Array.from(buffer.subarray(4 * (line * image.width + col), 4 * (line * image.width + col) + 4))
        }
        const rows = visibleParts(list).map((box) => {
          const patch = []
          for (const offset of [4, 6, 8])
            for (let i = 1; i <= 12; i++) patch.push(pixel(box.x + box.w * (i / 14), box.y + offset))
          return { ...box, scene: session.accepted.has(box.id), patch }
        })
        const mark = rows.find((r) => r.id === 'mark')
        let indicator = null
        if (mark) {
          let green = 0,
            blue = 0
          for (let y = mark.y + 8; y < mark.y + mark.h - 8; y += 2)
            for (let x = mark.x + 8; x < mark.x + mark.w - 8; x += 2) {
              const [r, g, b, a] = pixel(x, y)
              if (a > 200 && g > 140 && g > r + 70 && g > b + 50) green++
              if (a > 200 && b > 130 && b > r + 65 && b > g + 50) blue++
            }
          indicator = { green, blue }
        }
        resolve({ rows, indicator, top: list.scrollTop })
      } catch (e) {
        reject(e)
      }
    })
    requestDraw()
  })
}
