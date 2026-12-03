// The marble-hand tap sample — one complete overlay frame with the bend and
// fingertip from the same draw, for the tap gate.
import { installFrameReader } from './frameReader.mjs'

/**
 * One overlay frame, read straight out of the overlay canvas, plus the
 * live bend angles and the projected index tip from that same draw. The
 * changed count compares against the previous call, so two calls with an
 * interval between them measure exactly what moved in that interval.
 */
export async function tapFrame(page) {
  await installFrameReader(page)
  return page.evaluate(() => new Promise((resolve, reject) => {
    const renderer = window.__r3f.gl
    window.__r3f.invalidate()
    const timer = setTimeout(() => {
      stop()
      reject(new Error('no canvas draw for tap sample'))
    }, 5_000)
    // The bend and the projected tip are read in the same task as the pixels,
    // so all three describe one drawn frame.
    const stop = window.__marbleFrames.onCompleteDraw(() => {
      stop()
      clearTimeout(timer)
      try {
        const { width, height, pixels } = window.__marbleFrames.read()
        const previous = window.__marbleTapFrame
        if (previous && (previous.width !== width || previous.height !== height)) {
          throw new Error('tap sample resized')
        }
        let hash = 2166136261
        let changed = previous ? 0 : null
        let opaquePixels = 0
        for (let offset = 0; offset < pixels.length; offset += 4) {
          for (let channel = 0; channel < 4; channel++) hash = Math.imul(hash ^ pixels[offset + channel], 16777619)
          if (pixels[offset + 3] >= 250) opaquePixels++
          if (changed === null) continue
          const delta = Math.max(
            Math.abs(previous.pixels[offset] - pixels[offset]),
            Math.abs(previous.pixels[offset + 1] - pixels[offset + 1]),
            Math.abs(previous.pixels[offset + 2] - pixels[offset + 2]),
            Math.abs(previous.pixels[offset + 3] - pixels[offset + 3]),
          )
          if (delta >= 8) changed++
        }
        if (opaquePixels === 0) throw new Error('tap sample contained no opaque hand pixels')
        window.__marbleTapFrame = { width, height, pixels }
        const hand = window.__r3f.scene.getObjectByName('marble-hand-sculpture')
        const tip = hand.position.clone().set(0, 0, 0)
          .applyMatrix4(hand.matrixWorld).project(window.__r3f.camera)
        const rect = renderer.domElement.getBoundingClientRect()
        resolve({
          hash: hash >>> 0,
          changed,
          bend: [...hand.userData.marbleHandTap.uTapBend.value],
          tip: {
            x: rect.left + (tip.x + 1) * rect.width / 2,
            y: rect.top + (1 - tip.y) * rect.height / 2,
          },
        })
      } catch (error) {
        reject(error)
      }
    })
  }))
}
