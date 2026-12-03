// Crystal page reads — the functions the crystal-pointer gate installs in the
// page: a key's box in sheet coordinates, the typed text, the correction
// switch, and luminance grabs of the canvas around the hand.
//
// A grab draws until a draw holds nothing back (completeDraw.ts) and reads in
// the same task, because a WebGPU canvas texture is replaced once the browser
// presents. Ownership: run.mjs decides when to grab and what the grabs prove.
import { fileURLToPath } from 'node:url'

const instrumentsUrl = '/@fs' + fileURLToPath(new URL('..', import.meta.url))

export function installPageReads(page) {
  return page.evaluate(async (dir) => {
    const { snapshotCanvas } = await import(dir + 'canvasPixels.ts')
    const { drawUntilComplete } = await import(dir + 'completeDraw.ts')
    const host = document.querySelector('[data-munari-source-host][data-munari-instance="source"]')
    window.__box = (label) => {
      const el = host.querySelector(`.crystal-key[data-key="${label}"]`)
      if (!el) return null
      const k = el.getBoundingClientRect()
      const h = host.getBoundingClientRect()
      return { x: k.left - h.left + k.width / 2, y: k.top - h.top + k.height / 2 }
    }
    window.__typed = () => document.querySelector('.crystal-typed').textContent
    window.__correct = (on) => {
      const cb = document.querySelector('[data-crystal-correct]')
      // `.click()` and not a mouse gesture: the hand must not move between
      // the two frames clause 3 compares, or the crystal moves with it.
      if (cb.checked !== on) cb.click()
      return cb.checked
    }
    window.__frames = {}
    // Only the window around (hx, hy) is kept: the helper reads one pixel per
    // call, and both measurements below look nowhere else. `at` clamps to the
    // canvas first, so the stored span is the clamped span of the same reads.
    window.__grab = async (tag, hx, hy, win) => {
      const { gl, scene, camera } = window.__r3f
      // Read in the same task as a complete draw: a WebGPU canvas texture is
      // replaced once the browser presents.
      await drawUntilComplete(gl, () => gl.render(scene, camera))
      const c = gl.domElement
      const pixel = snapshotCanvas(c)
      const w = c.width
      const h = c.height
      const dpr = w / c.clientWidth
      const ch = c.clientHeight
      const clamp = (v, max) => Math.min(max - 1, Math.max(0, v))
      const x0 = clamp(Math.round((hx - win) * dpr), w)
      const x1 = clamp(Math.round((hx + win) * dpr), w)
      const y0 = clamp(Math.round((ch - (hy + win)) * dpr), h)
      const y1 = clamp(Math.round((ch - (hy - win)) * dpr), h)
      const rw = x1 - x0 + 1
      const lum = new Float32Array(rw * (y1 - y0 + 1))
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const [r, g, b] = pixel(gx, gy)
          lum[(gy - y0) * rw + (gx - x0)] = 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
      }
      window.__frames[tag] = { lum, x0, x1, y0, y1, rw, w, h, ch, dpr }
    }
    // How much brighter and darker one frame is than another over a window,
    // in luminance. Used against a knob that changes ONE term, so the
    // difference IS that term and nothing has to be masked off.
    window.__gain = (hx, hy, win) => {
      const A = window.__frames.on
      const B = window.__frames.off
      const at = (f, x, y) => {
        const gx = Math.min(f.w - 1, Math.max(0, Math.round(x * f.dpr)))
        const gy = Math.min(f.h - 1, Math.max(0, Math.round((f.ch - y) * f.dpr)))
        return f.lum[(gy - f.y0) * f.rw + (gx - f.x0)]
      }
      let up = 0
      let down = 0
      let peak = 0
      for (let y = hy - win; y <= hy + win; y++) {
        for (let x = hx - win; x <= hx + win; x++) {
          const d = at(A, x, y) - at(B, x, y)
          if (d > 1) up++
          if (d < -1) down++
          peak = Math.max(peak, d)
        }
      }
      return { up, down, peak: Math.round(peak) }
    }
    // Pixel row 0 is the BOTTOM of the canvas; every read below is in CSS px
    // from the top, so the flip happens once, here.
    window.__diff = (hx, hy, win, step, tipR) => {
      const A = window.__frames.on
      const B = window.__frames.off
      const at = (f, x, y) => {
        const gx = Math.min(f.w - 1, Math.max(0, Math.round(x * f.dpr)))
        const gy = Math.min(f.h - 1, Math.max(0, Math.round((f.ch - y) * f.dpr)))
        return f.lum[(gy - f.y0) * f.rw + (gx - f.x0)]
      }
      // The highlighted key is DARKER than its neighbours: the pad is lit
      // paper and the aimed-at key fills near-black. So a pixel that darkens
      // between the two frames is one the correction moved the highlight ON
      // TO, and a pixel that lightens is one it moved it off. `SIGN` is the
      // only place that fact lives, so a repalette is one number here.
      const SIGN = -1
      let on = 0
      let off = 0
      let tipOn = 0
      let tipOff = 0
      for (let y = hy - win; y <= hy + win; y++) {
        for (let x = hx - win; x <= hx + win; x++) {
          const d = (at(A, x, y) - at(B, x, y)) * SIGN
          const isOn = d > step
          const isOff = d < -step
          if (isOn) on++
          else if (isOff) off++
          if ((x - hx) ** 2 + (y - hy) ** 2 <= tipR * tipR) {
            if (isOn) tipOn++
            else if (isOff) tipOff++
          }
        }
      }
      return { on, off, tipOn, tipOff }
    }
  }, instrumentsUrl)
}
