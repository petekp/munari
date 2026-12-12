// The marble-hand pose sample — the drawn hand's projected index tip, wrist
// direction, press height and lowest world z, with the sheet's pointer state,
// for the gate's hand checks.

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
