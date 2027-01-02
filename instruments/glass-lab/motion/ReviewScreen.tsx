// Review viewport — compare decoded frames without resampling them before the difference pass.
import { useCallback, useLayoutEffect, useState, useRef } from 'react'
import type { Kind } from '../../../apps/lab/src/scenes/glass-lab/glassControlMotion'
import { entry, images, clamp, type Film } from './recordings'
export function Screen({
  film,
  source,
  kind,
  mode,
  frame,
  zoom,
  showTouch,
  onChange,
}: {
  film: Film
  source: number
  kind: Kind
  mode: number
  frame: number
  zoom: boolean
  showTouch: boolean
  onChange: () => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const cache = useRef(new Map<string, HTMLImageElement>())
  const requested = useRef(0)
  const [waiting, wait] = useState(true)
  useLayoutEffect(() => {
    cache.current.clear()
    wait(true)
  }, [film])
  const pos = useRef({ x: 0, y: 0 })
  useLayoutEffect(() => {
    const canvas = ref.current
    const serial = ++requested.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw Error('Canvas is unavailable')
    const get = (url: string) => {
      const bin = cache.current
      const existing = bin.get(url)
      if (existing) return existing
      const img = new Image()
      img.src = url
      bin.set(url, img)
      const oldest = bin.keys().next().value
      if (bin.size > 52 && oldest) bin.delete(oldest)
      return img
    }
    const pair = entry(film.frames, frame)
    const imgs = [get(entry(images, entry(pair, 0))), get(entry(images, entry(pair, source)))] as const
    const paint = () => {
      if (serial !== requested.current) return
      if (mode < 2) ctx.drawImage(mode === 0 ? imgs[0] : imgs[1], 0, 0)
      else {
        ctx.drawImage(imgs[0], 0, 0)
        const a = ctx.getImageData(0, 0, 1068, 336)
        ctx.drawImage(imgs[1], 0, 0)
        const b = ctx.getImageData(0, 0, 1068, 336)
        for (let i = 0; i < a.data.length; i++)
          if (i % 4 !== 3) a.data[i] = 4 * Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0))
        ctx.putImageData(a, 0, 0)
      }
      canvas.dataset.frame = String(frame)
      canvas.dataset.source = String(mode)
      canvas.dataset.variant = String(source)
      wait(false)
    }
    if (imgs.every((a) => a.complete && a.naturalWidth > 0)) paint()
    else Promise.all(imgs.map((i) => i.decode())).then(paint)
    for (let i = 1; i <= 5; i++)
      film.frames[frame + i]?.forEach((index, slot) => {
        if (slot !== 0 && slot !== source) return
        const img = get(entry(images, index))
        if (!img.complete) img.decode().catch(() => {})
      })
  }, [film, frame, mode, source])
  const wrapper = useRef(null)
  const pointer = film.inputs[entry(film.consumed, frame) - 1]
  const pan = useRef<{ x: number; y: number; a: number; b: number } | null>(null)
  const offset = useCallback(() => {
    if (ref.current)
      ref.current.style.transform = zoom
        ? 'scale(2) translate(' + pos.current.x + '%,' + pos.current.y + '%)'
        : ''
  }, [zoom])
  useLayoutEffect(() => {
    pos.current = { x: 0, y: 0 }
    offset()
  }, [film, offset])
  return (
    <div
      ref={wrapper}
      className="matrix"
      data-kind={kind}
      data-zoom={zoom}
      data-mode={mode}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        if (!zoom) {
          onChange()
          return
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        pan.current = { ...pos.current, a: e.clientX, b: e.clientY }
      }}
      onPointerMove={(e) => {
        const p = pan.current
        if (!p || !ref.current) return
        const box = ref.current.getBoundingClientRect()
        pos.current = {
          x: clamp(p.x + (100 * (e.clientX - p.a)) / box.width, -25, 25),
          y: clamp(p.y + (100 * (e.clientY - p.b)) / box.height, -22, 22),
        }
        offset()
      }}
      onLostPointerCapture={() => (pan.current = null)}
    >
      <canvas ref={ref} width="1068" height="336" style={{ opacity: waiting ? 0 : 1 }} />
      {showTouch && !zoom && pointer && pointer[3] < 3 && (
        <i
          className="finger"
          style={{
            left: 50 + (100 * pointer[1]) / (kind === 'switch' ? 150 : 356) + '%',
            top: 50 + (100 * pointer[2]) / (kind === 'switch' ? (112 * 150) / 356 : 112) + '%',
          }}
        />
      )}
    </div>
  )
}
