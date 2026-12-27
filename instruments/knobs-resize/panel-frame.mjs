// Knobs panel frame — a click is not a carry, a wall stops a carry, a
// short window opens in two columns and scrolls to every control, and a
// phone stands the panel under the art. On a short phone the page scrolls by
// a swipe, on a phone held sideways the panel stands beside the art, and a
// turn sizes the panel again.
//
// run.mjs calls these on the page it opened. A press on the carry
// handle that never moved it used to throw the panel off its rail, and a
// carry held past the viewport's edge chattered against it. In a window
// shorter than the panel, a wheel over the art scrolled nothing and
// focusing the resize grip left it out of view (2026-12-15, 1366×768). On a
// 390 px phone the panel covered the art.

// Where a panel anchor is drawn on screen: its place in the parked DOM,
// mapped through the mesh's UV box and projected by the live camera.
export function anchorPoint(page, name) {
  return page.evaluate((anchorName) => {
    const host = document.querySelector('[data-munari-surface="knobs-panel"]')
    const target = host?.querySelector(`[data-munari-anchor="${anchorName}"]`)
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    if (!host || !target || !mesh) return null
    mesh.geometry.computeBoundingBox()
    const box = mesh.geometry.boundingBox
    if (!box) return null
    const hostRect = host.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const u = (targetRect.left + targetRect.width / 2 - hostRect.left) / hostRect.width
    const v = (targetRect.top + targetRect.height / 2 - hostRect.top) / hostRect.height
    const point = mesh.position.clone().set(
      box.min.x + (box.max.x - box.min.x) * u,
      box.max.y - (box.max.y - box.min.y) * v,
      0,
    )
    mesh.localToWorld(point).project(window.__r3f.camera)
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    return {
      x: canvas.left + ((point.x + 1) / 2) * canvas.width,
      y: canvas.top + ((1 - point.y) / 2) * canvas.height,
    }
  }, name)
}

// The slab's centre and right edge on screen, in CSS px.
function panelOnScreen(page) {
  return page.evaluate(() => {
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    mesh.geometry.computeBoundingBox()
    const box = mesh.geometry.boundingBox
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    const toScreen = (x, y) => {
      const point = mesh.localToWorld(mesh.position.clone().set(x, y, 0)).project(window.__r3f.camera)
      return { x: canvas.left + ((point.x + 1) / 2) * canvas.width, y: canvas.top + ((1 - point.y) / 2) * canvas.height }
    }
    const centre = toScreen((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2)
    return { x: centre.x, y: centre.y, right: toScreen(box.max.x, 0).x, viewportWidth: canvas.width }
  })
}

const settle = (page, ms) => page.evaluate((wait) => new Promise((resolve) => setTimeout(resolve, wait)), ms)
// The slab's centre once it has stopped moving: ten display frames in a
// row within 0.05px. A fixed wait is not enough on a software-rendered
// runner, where CI read a slab still springing to its berth as a 2.4px
// shift (2026-12-16).
async function restingPanel(page) {
  let last = await panelOnScreen(page)
  let still = 0
  for (let frame = 0; frame < 600 && still < 10; frame++) {
    await frames(page, 1)
    const next = await panelOnScreen(page)
    still = Math.hypot(next.x - last.x, next.y - last.y) < 0.05 ? still + 1 : 0
    last = next
  }
  if (still < 10) throw new Error('knobs-resize: the panel never came to rest')
  return last
}

const frames = (page, count) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  }, count)

// The slab's tilt from rest and its right edge, read on consecutive
// display frames. A slab knocked against a wall every frame shows here
// as tilt, even when its centre barely moves.
function heldFrames(page, count) {
  return page.evaluate(async (n) => {
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    const rows = []
    for (let i = 0; i < n; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox
      const q = mesh.getWorldQuaternion(mesh.quaternion.clone())
      const edge = mesh.localToWorld(mesh.position.clone().set(box.max.x, 0, 0)).project(window.__r3f.camera)
      rows.push({ tilt: 2 * Math.acos(Math.min(1, Math.abs(q.w))), right: canvas.left + ((edge.x + 1) / 2) * canvas.width })
    }
    return { rows, viewportWidth: canvas.width }
  }, count)
}

// A press on the carry handle that never moves is a click, and leaves the
// slab on its rail. A carry held past the viewport's edge leaves the slab
// resting against that edge, not chattering at it.
export async function checkCarry(page, problems) {
  const before = await restingPanel(page)
  const handle = await anchorPoint(page, 'panel:carry')
  if (!handle) throw new Error('knobs-resize: missing carry handle')
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  await frames(page, 2)
  await page.mouse.move(handle.x + 6, handle.y)
  await frames(page, 2)
  await page.mouse.up()
  const afterClick = await restingPanel(page)
  const clickShift = Math.hypot(afterClick.x - before.x, afterClick.y - before.y)
  if (clickShift > 2) problems.push(`a press on the carry handle moved the panel ${clickShift.toFixed(1)}px`)

  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  for (let step = 1; step <= 12; step++) await page.mouse.move(handle.x + step * 60, handle.y)
  await settle(page, 1500)
  const held = await heldFrames(page, 40)
  await page.mouse.up()
  const tilts = held.rows.map((row) => row.tilt)
  const rights = held.rows.map((row) => row.right)
  const tiltSpread = Math.max(...tilts) - Math.min(...tilts)
  const edgeSpread = Math.max(...rights) - Math.min(...rights)
  const overhang = Math.max(...rights) - held.viewportWidth
  if (tiltSpread > 0.002) problems.push(`a carry held past the right wall shook the slab ${tiltSpread.toFixed(4)} rad`)
  if (edgeSpread > 1) problems.push(`a carry held past the right wall moved its edge ${edgeSpread.toFixed(1)}px`)
  if (overhang > 2) problems.push(`a carry held past the right wall left the panel ${overhang.toFixed(1)}px past it`)
  if (overhang < -20) problems.push(`a carry 720px to the right never reached the wall (edge ${(-overhang).toFixed(1)}px inside it)`)
  console.log(
    `knobs-resize: carry click shift ${clickShift.toFixed(1)}px; held tilt spread ${tiltSpread.toFixed(4)} rad, edge spread ${edgeSpread.toFixed(2)}px, overhang ${overhang.toFixed(1)}px`,
  )
}

// A window shorter than the panel scrolls the page: a wheel over the art
// moves it, and focusing the grip at the panel's foot brings it into view.
function panelBox(page) {
  return page.evaluate(() => {
    const box = document.querySelector('[data-munari-surface="knobs-panel"] .knb-panel')?.getBoundingClientRect()
    return box ? { width: box.width, height: box.height } : null
  })
}

export async function checkShortWindow(page, problems) {
  const scrollTop = () => page.evaluate(() => document.querySelector('.knb-page')?.scrollTop ?? Number.NaN)
  // Two columns are 512 px wide and 463 px tall; one column is 721.
  await restingPanel(page)
  const opened = await panelBox(page)
  if (!opened || opened.width !== 512 || !(opened.height < 500))
    problems.push(`the short window opened the panel at ${opened?.width}×${opened?.height}, not in two columns`)
  const overflow = await page.evaluate(() => {
    const scroller = document.querySelector('.knb-page')
    return scroller ? scroller.scrollHeight - scroller.clientHeight : 0
  })
  if (!(overflow > 0)) {
    problems.push(`the short window did not overflow (${overflow}px)`)
    return
  }
  await page.mouse.move(150, 240)
  const wheelTarget = await page.evaluate(() => document.elementFromPoint(150, 240)?.tagName ?? 'none')
  await page.mouse.wheel({ deltaY: 200 })
  await settle(page, 300)
  const wheeled = await scrollTop()
  if (!(wheeled > 0)) problems.push(`a wheel over the art left the page unscrolled (scrollTop ${wheeled})`)

  await page.evaluate(() => {
    const scroller = document.querySelector('.knb-page')
    if (scroller) scroller.scrollTop = 0
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await settle(page, 200)
  await page.evaluate(() => {
    document.querySelector('[data-munari-surface="knobs-panel"] [data-munari-anchor="panel:resize"]')?.focus()
  })
  await restingPanel(page)
  const revealed = await scrollTop()
  const grip = await anchorPoint(page, 'panel:resize')
  const viewportHeight = await page.evaluate(() => window.innerHeight)
  const inView = (point) => point !== null && point.y > 0 && point.y < viewportHeight
  if (!inView(grip))
    problems.push(`focusing the resize grip left it out of view (grip y ${grip?.y.toFixed(0)}, window ${viewportHeight}, scrollTop ${revealed})`)

  await page.evaluate(() => {
    const scroller = document.querySelector('.knb-page')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  })
  await settle(page, 200)
  await page.evaluate(() => {
    document.querySelector('[data-munari-surface="knobs-panel"] [data-munari-anchor="panel:carry"]')?.focus()
  })
  await restingPanel(page)
  const handle = await anchorPoint(page, 'panel:carry')
  const handleScrollTop = await scrollTop()
  if (!inView(handle))
    problems.push(`focusing the carry handle left it out of view (handle y ${handle?.y.toFixed(0)}, window ${viewportHeight}, scrollTop ${handleScrollTop})`)

  // A keyboard resize changes the arrangement under the grip it moved:
  // End reaches two columns and Home returns to one, with the grip at the
  // foot of a taller panel. The grip must still be in view after each.
  await page.evaluate(() => {
    document.querySelector('[data-munari-surface="knobs-panel"] [data-munari-anchor="panel:resize"]')?.focus()
  })
  for (const key of ['End', 'Home']) {
    await page.keyboard.press(key)
    await settle(page, 300)
    await restingPanel(page)
    const stepped = await anchorPoint(page, 'panel:resize')
    if (!inView(stepped))
      problems.push(`after ${key} on the resize grip, the grip was out of view (grip y ${stepped?.y.toFixed(0)}, scrollTop ${await scrollTop()})`)
  }

  // The grip is the panel's frame, so it comes after every control.
  await page.evaluate(() => {
    document.querySelector('[data-munari-surface="knobs-panel"] [data-munari-anchor="toggle:mirror"]')?.focus()
  })
  await page.keyboard.press('Tab')
  const afterMirror = await page.evaluate(() => document.activeElement?.getAttribute('data-munari-anchor') ?? 'none')
  if (afterMirror !== 'panel:resize') problems.push(`Tab after the last switch reached ${afterMirror}, not the resize grip`)
  console.log(
    `knobs-resize: short window overflow ${overflow}px, wheel over ${wheelTarget} scrollTop ${wheeled}, focused grip at y ${grip?.y.toFixed(0)} and handle at y ${handle?.y.toFixed(0)} of ${viewportHeight}, Tab after mirror reaches ${afterMirror}`,
  )
}

// The panel, the art's box and every control's drawn centre.
async function phoneLayout(page) {
  await restingPanel(page)
  const layout = await page.evaluate(() => {
    const host = document.querySelector('[data-munari-surface="knobs-panel"]')
    const panel = host?.querySelector('.knb-panel')?.getBoundingClientRect()
    const art = document.querySelector('.knb-art svg')?.getBoundingClientRect()
    const scroller = document.querySelector('.knb-page')
    const controls = [...(host?.querySelectorAll('[data-munari-anchor^="knob:"], [data-munari-anchor^="toggle:"]') ?? [])]
    return {
      width: panel?.width,
      height: panel?.height,
      art: { width: art?.width, height: art?.height },
      overflow: [scroller.scrollWidth - scroller.clientWidth, scroller.scrollHeight - scroller.clientHeight],
      coarse: matchMedia('(pointer: coarse)').matches,
      names: controls.map((element) => element.getAttribute('data-munari-anchor')),
      viewport: { width: innerWidth, height: innerHeight },
    }
  })
  const points = []
  for (const name of layout.names) points.push({ name, ...(await anchorPoint(page, name)) })
  return { ...layout, points }
}

// A finger's drag from one point, in ten moves.
async function swipe(page, from, dy) {
  await page.touchscreen.touchStart(from.x, from.y)
  for (let step = 1; step <= 10; step++) {
    await page.touchscreen.touchMove(from.x, from.y + (dy * step) / 10)
  }
  await page.touchscreen.touchEnd()
  await restingPanel(page)
  return page.evaluate(() => document.querySelector('.knb-page').scrollTop)
}

// On a phone shorter than the art and the panel, the panel follows the art
// and a swipe on either scrolls to every control. A turn of a dial does not.
export async function checkShortPhone(page, problems) {
  const at = await phoneLayout(page)
  const { width: vw, height: vh } = at.viewport
  if (!at.coarse) throw new Error('knobs-resize: the short phone has no coarse pointer, so its layout was not checked')
  if (!(at.art.height >= 200 && at.art.height < vh)) problems.push(`on a ${vw}×${vh} phone the art's box is ${at.art.height}px tall`)
  const toTop = () => page.evaluate(() => { document.querySelector('.knb-page').scrollTop = 0 })
  const overArt = await swipe(page, { x: vw / 2, y: at.art.height / 2 }, -120)
  if (!(overArt > 60)) problems.push(`on a short phone a 120px swipe over the art scrolled the page ${overArt}px`)
  await toTop()
  const dial = (await phoneLayout(page)).points.find((point) => point.name === 'knob:hue')
  const overDial = await swipe(page, dial, -60)
  if (overDial !== 0) problems.push(`on a short phone a turn of a dial scrolled the page ${overDial}px`)
  const face = await anchorPoint(page, 'screw:tl')
  if (!(face.y < vh)) throw new Error(`knobs-resize: the panel's face starts at ${face.y.toFixed(0)}px, below the ${vh}px window, so no swipe can start on it`)
  const overFace = await swipe(page, face, -120)
  if (!(overFace > 60)) problems.push(`on a short phone a 120px swipe over the panel's face scrolled the page ${overFace}px`)
  await page.evaluate(() => { const scroller = document.querySelector('.knb-page'); scroller.scrollTop = scroller.scrollHeight })
  const end = await phoneLayout(page)
  const hidden = end.points.filter((point) => point.name.startsWith('toggle:') && !(point.y > 0 && point.y < vh))
  if (hidden.length) problems.push(`on a short phone the end of the page did not show ${hidden.map((point) => point.name).join(', ')}`)
  console.log(`knobs-resize: short phone ${vw}×${vh}, art ${at.art.height}px, swipe over art ${overArt}px, face ${overFace}px, dial ${overDial}px`)
}

// How far past the window each edge of the drawn panel stands, over its four
// corners. A negative number is the room that is left.
function panelOverhang(page) {
  return page.evaluate(() => {
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    mesh.geometry.computeBoundingBox()
    const { min, max } = mesh.geometry.boundingBox
    const corners = [[min.x, min.y], [min.x, max.y], [max.x, min.y], [max.x, max.y]].map(([x, y]) =>
      mesh.localToWorld(mesh.position.clone().set(x, y, 0)).project(window.__r3f.camera))
    return Math.max(...corners.flatMap(({ x, y }) => [(x - 1) * (innerWidth / 2), (Math.abs(y) - 1) * (innerHeight / 2)]))
  })
}

// On a phone held sideways every control stands beside the art, the whole
// panel is drawn inside the window however it leans after a finger, and
// nothing scrolls.
export async function checkSideways(page, problems) {
  const at = await phoneLayout(page)
  const { width: vw, height: vh } = at.viewport
  if (!at.coarse) throw new Error('knobs-resize: the sideways phone has no coarse pointer, so its layout was not checked')
  const size = `${vw}×${vh}`
  if (at.overflow.some((value) => value > 0)) problems.push(`on a ${size} phone the page scrolls ${at.overflow.join(' and ')}px`)
  if (Math.abs(at.art.width + at.width + 28 - vw) > 1) problems.push(`on a ${size} phone the art ${at.art.width}px and the panel ${at.width}px do not share the width`)
  const outside = at.points.filter((point) => !(point.x > at.art.width && point.x < vw && point.y > 0 && point.y < vh))
  if (at.points.length < 8 || outside.length) problems.push(`on a ${size} phone these controls were outside the window or over the art: ${outside.map((point) => point.name).join(', ')}`)
  const overhangs = []
  for (const point of at.points) {
    await page.touchscreen.tap(point.x, point.y)
    await restingPanel(page)
    overhangs.push(await panelOverhang(page))
  }
  const overhang = Math.max(...overhangs)
  if (!(overhang < 0)) problems.push(`on a ${size} phone the panel is drawn ${overhang.toFixed(1)}px past the window`)
  console.log(`knobs-resize: sideways phone ${size}, room at the panel's edges ${(-overhang).toFixed(1)}px, panel ${at.width}×${at.height} beside ${at.art.width}px of art`)
}

// On a phone the panel stands under the art, as wide as the insets allow,
// and every dial and switch is drawn inside the window below the art's box.
export async function checkPhone(page, problems) {
  await restingPanel(page)
  const layout = await page.evaluate(() => {
    const host = document.querySelector('[data-munari-surface="knobs-panel"]')
    const box = host?.querySelector('.knb-panel')?.getBoundingClientRect()
    const art = document.querySelector('.knb-art svg')?.getBoundingClientRect()
    const controls = [...(host?.querySelectorAll('[data-munari-anchor^="knob:"], [data-munari-anchor^="toggle:"]') ?? [])]
    return {
      width: box?.width,
      height: box?.height,
      artHeight: art?.height,
      names: controls.map((element) => element.getAttribute('data-munari-anchor')),
      viewport: { width: innerWidth, height: innerHeight },
    }
  })
  const { width: vw, height: vh } = layout.viewport
  if (layout.width !== vw - 52) problems.push(`on a ${vw}px phone the panel opened ${layout.width}px wide, not ${vw - 52}`)
  if (Math.abs(layout.artHeight - (vh - layout.height - 52)) > 1)
    problems.push(`on a phone the art's box is ${layout.artHeight}px tall, not the ${vh - layout.height - 52}px above the panel`)
  const outside = []
  for (const name of layout.names) {
    const point = await anchorPoint(page, name)
    if (!point || point.x < 0 || point.x > vw || point.y < layout.artHeight || point.y > vh)
      outside.push(`${name} at ${point?.x.toFixed(0)},${point?.y.toFixed(0)}`)
  }
  if (layout.names.length < 8) problems.push(`on a phone the panel showed ${layout.names.length} controls, not 8`)
  if (outside.length) problems.push(`on a ${vw}×${vh} phone these controls were drawn outside the window or over the art: ${outside.join(', ')}`)
  console.log(
    `knobs-resize: phone ${vw}×${vh}, panel ${layout.width}×${layout.height} under ${layout.artHeight}px of art, ${layout.names.length - outside.length} of ${layout.names.length} controls in view below it`,
  )
}
