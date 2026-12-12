// The marble-hand pose sample — the drawn hand's projected index tip, wrist
// direction, press height and lowest world z, with the sheet's pointer state,
// for the gate's hand checks, and the checks themselves.

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

export function readHand(page) {
  return page.evaluate(() => {
    const state = window.__r3f
    const hand = state?.scene.getObjectByName('marble-hand-sculpture')
    const group = state?.scene.getObjectByName('marble-hand-pointer')
    const sheet = document.querySelector('.mh-app > .mh-sheet')
    if (!hand?.geometry || !group) return null
    const positions = hand.geometry.getAttribute('position')
    const wristX = hand.geometry.boundingBox.min.x
    const point = hand.position.clone()
    const wrist = hand.position.clone().set(0, 0, 0)
    let wristCount = 0
    let tip = null
    let minWorldZ = Infinity
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index)
      if (point.x === 0 && point.y === 0 && point.z === 0) tip = point.clone()
      if (Math.abs(point.x - wristX) < 0.0001) {
        wrist.add(point)
        wristCount++
      }
      minWorldZ = Math.min(minWorldZ, point.applyMatrix4(hand.matrixWorld).z)
    }
    if (!tip || wristCount === 0) throw new Error('loaded mesh has no real tip or wrist boundary')
    const rect = state.gl.domElement.getBoundingClientRect()
    const project = (vertex) => {
      vertex.applyMatrix4(hand.matrixWorld).project(state.camera)
      return {
        x: rect.left + (vertex.x + 1) * rect.width / 2,
        y: rect.top + (1 - vertex.y) * rect.height / 2,
      }
    }
    const indexTip = project(tip)
    const cutWrist = project(wrist.divideScalar(wristCount))
    return {
      tip: indexTip,
      wrist: { x: cutWrist.x - indexTip.x, y: cutWrist.y - indexTip.y },
      height: group.position.z,
      minWorldZ,
      cursor: getComputedStyle(sheet).cursor,
      pointerAttribute: sheet.hasAttribute('data-marble-hand-pointer'),
      canvasPointerEvents: getComputedStyle(state.gl.domElement).pointerEvents,
      shaderFailures: window.__marbleShaderFailures(),
    }
  })
}

export function checkHand(sample, point, label) {
  requireThat(sample, `${label}: no loaded marble-hand-sculpture`)
  const error = Math.hypot(sample.tip.x - point.x, sample.tip.y - point.y)
  requireThat(error <= 1, `${label}: projected tip missed the pointer by ${error.toFixed(3)}px`)
  requireThat(sample.wrist.x > 0 && sample.wrist.y > 0,
    `${label}: wrist did not trail down/right: ${JSON.stringify(sample.wrist)}`)
  requireThat(sample.minWorldZ > 0, `${label}: stone crossed the page at z=${sample.minWorldZ}`)
  requireThat(sample.cursor === 'none', `${label}: native page cursor became ${sample.cursor}`)
  requireThat(sample.pointerAttribute, `${label}: loaded native sheet did not own cursor suppression`)
  requireThat(sample.canvasPointerEvents === 'none',
    `${label}: decorative canvas intercepted the page with pointer-events:${sample.canvasPointerEvents}`)
  requireThat(sample.shaderFailures === 0, `${label}: ${sample.shaderFailures} shaders failed to build, compile or link`)
  return error
}

// Moves the fixed frame that holds the overlay canvas by a transform. That
// raises no resize and no scroll, so R3F's size keeps its old left and top,
// and a hand mapped through it misses the pointer by the move. Resolves a
// function that puts the frame back.
export async function shiftCanvas(page, x, y) {
  const moved = await page.evaluate((transform) => {
    let frame = window.__r3f.gl.domElement
    while (frame && getComputedStyle(frame).position !== 'fixed') frame = frame.parentElement
    if (!frame) return false
    frame.style.transform = transform
    return true
  }, `translate(${x}px, ${y}px)`)
  requireThat(moved, 'moved canvas: no fixed frame holds the overlay canvas')
  return () => page.evaluate(() => {
    let frame = window.__r3f.gl.domElement
    while (frame && getComputedStyle(frame).position !== 'fixed') frame = frame.parentElement
    frame.style.transform = ''
  })
}
