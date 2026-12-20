// Knobs shade holes — every frame that draws the face shade during a grip
// drag cuts each hole under the readout window it frames.
//
// run.mjs calls this on the page it opened. The windows stand on the live
// layout while the committed anchor receipt trails it, and the shade cut its
// holes from the receipt: across both breakpoints a hole stood up to 618
// device px off its window, in 52 of 250 drawn frames (M2, Chrome 159, DSF 2,
// 2026-12-19). The per-step sweep in run.mjs waits for a settled frame, by
// which time the receipt has caught up, so it never saw this.
//
// Each row is read in the shade's own `onAfterRender`, from the geometry and
// matrices that draw used. Hole order is the DOM's readout order, the order
// the scene cuts them in. Limits: centres only, not hole size; the readout
// window mesh stands for the drawn window, not the captured pixels under it.

import { anchorPoint } from './panel-frame.mjs'

const MAX_HOLE_OFFSET = 1 // device px: a hole stands under its window to the pixel

export async function checkShadeHoles(page, problems) {
  const installed = await page.evaluate(() => {
    const shade = window.__r3f.scene.getObjectByName('knobs-face-shade')
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    const host = document.querySelector('[data-munari-surface="knobs-panel"]')
    if (!shade || !mesh || !host) return false
    const Vector = mesh.position.constructor
    const rows = (window.__knobsShadeRows = [])
    const project = (object, x, y) => {
      const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
      const point = object.localToWorld(new Vector(x, y, 0)).project(window.__r3f.camera)
      return {
        x: ((point.x + 1) / 2) * canvas.width * devicePixelRatio,
        y: ((1 - point.y) / 2) * canvas.height * devicePixelRatio,
      }
    }
    shade.onAfterRender = () => {
      const shapes = shade.geometry.parameters?.shapes
      const outline = Array.isArray(shapes) ? shapes[0] : shapes
      const holes = (outline?.holes ?? []).map((hole) => {
        const points = hole.getPoints(4)
        const xs = points.map((p) => p.x)
        const ys = points.map((p) => p.y)
        return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
      })
      const keys = [...host.querySelectorAll('[data-munari-anchor^="readout:"]')].map((el) =>
        el.dataset.munariAnchor.slice('readout:'.length),
      )
      let worst = 0
      let worstKey = null
      let unmatched = 0
      let trailing = 0
      keys.forEach((key, i) => {
        const readout = window.__r3f.scene.getObjectByName(`knobs-readout-${key}`)
        if (!readout || !holes[i]) {
          unmatched++
          return
        }
        const local = mesh.worldToLocal(readout.getWorldPosition(new Vector()))
        const hole = project(shade, holes[i].x, holes[i].y)
        const drawn = project(mesh, local.x, local.y)
        const offset = Math.hypot(hole.x - drawn.x, hole.y - drawn.y)
        // The window's parent is its live-layout correction, nonzero while
        // the receipt trails the layout: the frames this check exists for.
        trailing = Math.max(trailing, Math.hypot(readout.parent.position.x, readout.parent.position.y))
        if (offset > worst) {
          worst = offset
          worstKey = key
        }
      })
      rows.push({ width: mesh.geometry.parameters.width, worst, worstKey, unmatched, trailing, holes: holes.length })
    }
    return true
  })
  if (!installed) {
    problems.push('shade holes: the face shade, panel mesh or host is missing')
    return
  }

  const grip = await anchorPoint(page, 'panel:resize')
  if (!grip) {
    problems.push('shade holes: missing resize handle')
    return
  }
  // Continuous drags with one animation frame per move, both directions,
  // through both breakpoints: the frames between a layout and the paint
  // that commits its anchors are the ones under test.
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
  let x = grip.x
  await page.mouse.move(x, grip.y)
  await page.mouse.down()
  for (const [step, moves] of [[30, 10], [-30, 10], [12, 25], [-12, 25]]) {
    for (let i = 0; i < moves; i++) {
      x += step
      await page.mouse.move(x, grip.y)
      await frame()
    }
  }
  await page.mouse.up()
  for (let i = 0; i < 10; i++) await frame()
  const rows = await page.evaluate(() => {
    const shade = window.__r3f.scene.getObjectByName('knobs-face-shade')
    if (shade) shade.onAfterRender = () => {}
    return window.__knobsShadeRows
  })

  const widths = new Set(rows.map((row) => Math.round(row.width)))
  if (rows.length < 20 || widths.size < 8) {
    problems.push(`shade holes: the drag drew ${rows.length} frames over ${widths.size} widths, too few to judge`)
    return
  }
  if (!rows.some((row) => row.trailing > 1)) {
    problems.push(`shade holes: no drawn frame of ${rows.length} caught the anchor receipt trailing the layout`)
    return
  }
  const unmatched = rows.filter((row) => row.unmatched > 0 || row.holes === 0)
  if (unmatched.length) problems.push(`shade holes: ${unmatched.length} of ${rows.length} frames had a window with no hole`)
  const off = rows.filter((row) => row.worst > MAX_HOLE_OFFSET)
  const worst = rows.reduce((a, b) => (b.worst > a.worst ? b : a))
  if (off.length) {
    problems.push(
      `shade holes: ${off.length} of ${rows.length} drawn frames cut a hole more than ${MAX_HOLE_OFFSET} device px off its window, worst ${worst.worst.toFixed(1)} (${worst.worstKey} at ${worst.width}px)`,
    )
  } else {
    const trailed = rows.filter((row) => row.trailing > 1).length
    console.log(`knobs-resize: shade holes within ${worst.worst.toFixed(2)} device px of their windows over ${rows.length} drawn frames, ${widths.size} widths, ${trailed} with the receipt trailing`)
  }
}
