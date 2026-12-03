// The marble-hand frame reader — one wrapper on the overlay renderer that
// hands each completed frame's pixels to the gate in the task that drew them.
import { fileURLToPath } from 'node:url'

const canvasPixelsUrl = '/@fs' + fileURLToPath(new URL('../canvasPixels.ts', import.meta.url))
const completeDrawUrl = '/@fs' + fileURLToPath(new URL('../completeDraw.ts', import.meta.url))

// One permanent wrapper on the overlay renderer. A listener runs once per
// frame, when the outermost render of the main scene to the canvas returns:
// SurfaceCanvas has then drawn through its pipeline and closed its frame
// tail, and the canvas is readable in this task on both backends. The
// overlay draws on demand, so a reader that waits for a frame requests one.
// `onCompleteDraw` and `next` skip a frame that held an object back while its
// pipelines built, such as the first frame after a material swap, and request
// another (completeDraw.ts).
export function installFrameReader(page) {
  return page.evaluate(async (pixelsUrl, completeDrawUrl) => {
    if (window.__marbleFrames) return
    const { readCanvasRect, gpuErrors } = await import(pixelsUrl)
    const { isCompleteDraw } = await import(completeDrawUrl)
    const renderer = window.__r3f.gl
    const errors = gpuErrors(renderer)
    const listeners = new Set()
    const render = renderer.render
    let depth = 0
    renderer.render = function (world, camera) {
      depth++
      try {
        render.call(this, world, camera)
      } finally {
        depth--
      }
      if (depth > 0 || this.getRenderTarget() !== null || world !== window.__r3f.scene) return
      for (const listener of [...listeners]) listener()
    }
    window.__marbleFrames = {
      listen(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      // Premultiplied RGBA, rows from the bottom up.
      read() {
        const canvas = renderer.domElement
        const { width, height } = canvas
        if (width <= 0 || height <= 0 || errors() !== 0) throw new Error('unreadable overlay canvas')
        return { width, height, pixels: readCanvasRect(canvas, 0, 0, width, height) }
      },
      // Calls `listener` after each frame that held nothing back.
      onCompleteDraw(listener) {
        return this.listen(() => {
          if (isCompleteDraw(renderer)) listener()
          else window.__r3f.invalidate()
        })
      },
      // The next completed frame's pixels, read in the task that drew them.
      next(label) {
        return new Promise((resolve, reject) => {
          window.__r3f.invalidate()
          const timer = setTimeout(() => {
            stop()
            reject(new Error(`no canvas draw for ${label}`))
          }, 5_000)
          const stop = this.onCompleteDraw(() => {
            stop()
            clearTimeout(timer)
            try {
              resolve(this.read())
            } catch (error) {
              reject(error)
            }
          })
        })
      },
    }
  }, canvasPixelsUrl, completeDrawUrl)
}
