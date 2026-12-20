// Knobs shade holes — every frame that draws the face shade during a grip
// drag cuts each hole under the readout window it frames, and every readout
// window and dial ring samples the face where it stands.
//
// run.mjs calls this on the page it opened. The windows stand on the live
// layout while the committed anchor receipt trails it, and the shade cut its
// holes from the receipt: across both breakpoints a hole stood up to 618
// device px off its window, in 52 of 250 drawn frames (M2, Chrome 159, DSF 2,
// 2026-12-19). The per-step sweep in run.mjs waits for a settled frame, by
// which time the receipt has caught up, so it never saw this. The windows
// sampled the capture at the receipt's uv while standing on the live layout:
// in 50 of 263 drawn frames a window showed the face from more than 1 device
// px away from where it stood, at most 619 (M2, Chrome 159, DSF 2,
// 2026-12-20).
//
// Each row is read in the shade's own `onAfterRender`, from the geometry and
// matrices that draw used. Hole order is the DOM's readout order, the order
// the scene cuts them in. A window's sample is the centre of its uv box,
// placed on the face through the face plane's own uv; the face and the
// emitters sample the capture with raw uv, so a sample that lands where the
// emitter stands shows the face under it. Limits: centres only, not hole or
// sample size; the readout window mesh stands for the drawn window, not the
// captured pixels under it.

import { anchorPoint } from './panel-frame.mjs'

const MAX_HOLE_OFFSET = 1 // device px: a hole stands under its window to the pixel
const MAX_SAMPLE_OFFSET = 1 // device px: an emitter shows the face under it to the pixel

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
    const uvCentre = (geometry) => {
      const uv = geometry.attributes.uv
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity
      for (let i = 0; i < uv.count; i++) {
        uMin = Math.min(uMin, uv.getX(i)); uMax = Math.max(uMax, uv.getX(i))
        vMin = Math.min(vMin, uv.getY(i)); vMax = Math.max(vMax, uv.getY(i))
      }
      return { u: (uMin + uMax) / 2, v: (vMin + vMax) / 2 }
    }
    // How far from where it stands an emitter samples the face, in device px.
    const sampleOffset = (emitter) => {
      const { width, height } = mesh.geometry.parameters
      const local = mesh.worldToLocal(emitter.getWorldPosition(new Vector()))
      const centre = uvCentre(emitter.geometry)
      const stands = project(mesh, local.x, local.y)
      const samples = project(mesh, (centre.u - 0.5) * width, (centre.v - 0.5) * height)
      return Math.hypot(samples.x - stands.x, samples.y - stands.y)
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
      let worstSample = 0
      let worstSampleName = null
      let emitters = 0
      for (const key of keys) {
        for (const name of [`knobs-readout-${key}`, `knobs-dial-ring-${key}`]) {
          const emitter = window.__r3f.scene.getObjectByName(name)
          if (!emitter) continue
          emitters++
          const offset = sampleOffset(emitter)
          if (offset > worstSample) {
            worstSample = offset
            worstSampleName = name
          }
        }
      }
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
      rows.push({ width: mesh.geometry.parameters.width, worst, worstKey, unmatched, trailing, holes: holes.length, worstSample, worstSampleName, emitters })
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
  const expectedEmitters = 2 * rows[0].holes
  const short = rows.filter((row) => row.emitters !== expectedEmitters)
  if (short.length) problems.push(`shade holes: ${short.length} of ${rows.length} frames drew fewer than ${expectedEmitters} windows and dial rings`)
  const misSampled = rows.filter((row) => row.worstSample > MAX_SAMPLE_OFFSET)
  const worstSample = rows.reduce((a, b) => (b.worstSample > a.worstSample ? b : a))
  if (misSampled.length) {
    problems.push(
      `face samples: ${misSampled.length} of ${rows.length} drawn frames had an emitter sample the face more than ${MAX_SAMPLE_OFFSET} device px from where it stands, worst ${worstSample.worstSample.toFixed(1)} (${worstSample.worstSampleName} at ${worstSample.width}px)`,
    )
  } else {
    console.log(`knobs-resize: windows and dial rings sample the face within ${worstSample.worstSample.toFixed(2)} device px of where they stand over ${rows.length} drawn frames`)
  }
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
