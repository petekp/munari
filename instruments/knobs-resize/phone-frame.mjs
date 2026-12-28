// Knobs in a small window — on a phone the art and all eight controls show at
// once, the panel under the art when the phone is upright and beside it when it
// is sideways, and a turn sizes the panel again. In a narrow window the panel
// stands under the art, and a short one scrolls by a swipe.
//
// run.mjs calls these on the page it opened. On a 390 px phone the panel
// covered the art, and sideways it was taller than the window.

import { anchorPoint, restingPanel } from './panel-frame.mjs'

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

const scrollTop = (page) => page.evaluate(() => document.querySelector('.knb-page').scrollTop)

// A finger's drag from one point, in ten moves.
async function swipe(page, from, dy) {
  await page.touchscreen.touchStart(from.x, from.y)
  for (let step = 1; step <= 10; step++) {
    await page.touchscreen.touchMove(from.x, from.y + (dy * step) / 10)
  }
  await page.touchscreen.touchEnd()
}

// The page's scroll once it has stopped: ten display frames in a row at one
// place. A swipe that ends fast leaves the page gliding.
async function restingScroll(page) {
  await page.evaluate(() => { window.__scroll = { top: Number.NaN, still: 0 } })
  await page.waitForFunction(() => {
    const { scrollTop } = document.querySelector('.knb-page')
    window.__scroll = { top: scrollTop, still: scrollTop === window.__scroll.top ? window.__scroll.still + 1 : 0 }
    return window.__scroll.still >= 10
  }, { polling: 'raf', timeout: 20_000 })
  return scrollTop(page)
}

// How far a 120 px swipe up scrolled the page, read once it passes `least` and
// the page has stopped.
async function scrolledBySwipe(page, from, least) {
  const before = await scrollTop(page)
  await swipe(page, from, -120)
  // A page that never scrolls runs into the limit, and its scrollTop says so.
  await page.waitForFunction((past) => document.querySelector('.knb-page').scrollTop > past, { timeout: 20_000 }, before + least).catch(() => {})
  return (await restingScroll(page)) - before
}

// In a narrow window shorter than the art and the panel, the panel follows the
// art and a swipe on either scrolls to every control. A turn of a dial does not.
export async function checkShortTouchWindow(page, problems) {
  const at = await phoneLayout(page)
  const { width: vw, height: vh } = at.viewport
  if (!at.coarse) throw new Error('knobs-resize: the short touch window has no coarse pointer, so its layout was not checked')
  if (!(at.art.height >= 200 && at.art.height < vh)) problems.push(`in a ${vw}×${vh} touch window the art's box is ${at.art.height}px tall`)
  // The dial goes first, on a page still at its top. A scroll it started by
  // mistake would show within the ten frames the panel rests.
  await swipe(page, at.points.find((point) => point.name === 'knob:hue'), -60)
  await restingPanel(page)
  const overDial = await scrollTop(page)
  if (overDial !== 0) problems.push(`in a short touch window a turn of a dial scrolled the page ${overDial}px`)
  const face = await anchorPoint(page, 'screw:tl')
  if (!(face.y < vh)) throw new Error(`knobs-resize: the panel's face starts at ${face.y.toFixed(0)}px, below the ${vh}px window, so no swipe can start on it`)
  const overFace = await scrolledBySwipe(page, face, 60)
  if (!(overFace > 60)) problems.push(`in a short touch window a 120px swipe over the panel's face scrolled the page ${overFace}px`)
  // The art is still under this point after the page scrolled 120 px.
  const overArt = await scrolledBySwipe(page, { x: vw / 2, y: at.art.height / 2 }, 60)
  if (!(overArt > 60)) problems.push(`in a short touch window a 120px swipe over the art scrolled the page ${overArt}px`)
  // The drawn panel follows the page after the canvas has gone to drawing on
  // demand too, which it does 6 s after the last pointer event. It draws its
  // last frames as it changes over, so the jump waits for those as well.
  await page.waitForFunction(() => window.__r3f.get().frameloop === 'demand', { timeout: 30_000 })
  const before = await phoneLayout(page)
  const paged = await scrollTop(page)
  await page.evaluate(() => { document.querySelector('.knb-page').scrollTop = 0 })
  const panelMoved = (await phoneLayout(page)).points[0].y - before.points[0].y
  if (Math.abs(panelMoved - paged) > 5) problems.push(`in a short touch window the page scrolled ${paged.toFixed(0)}px at rest and the drawn panel moved ${panelMoved.toFixed(0)}px`)
  await page.evaluate(() => { const scroller = document.querySelector('.knb-page'); scroller.scrollTop = scroller.scrollHeight })
  const end = await phoneLayout(page)
  const hidden = end.points.filter((point) => point.name.startsWith('toggle:') && !(point.y > 0 && point.y < vh))
  if (hidden.length) problems.push(`in a short touch window the end of the page did not show ${hidden.map((point) => `${point.name} at y ${point.y.toFixed(0)}`).join(', ')} of ${vh}`)
  console.log(`knobs-resize: short touch window ${vw}×${vh}, art ${at.art.height}px, swipe over art ${overArt}px, face ${overFace}px, dial ${overDial}px; at rest the page scrolled ${paged.toFixed(0)}px and the panel ${panelMoved.toFixed(0)}px`)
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

// The control nearest each corner of the panel. The panel leans toward the last
// finger, further the further it is from the centre, so these lean it most.
function cornerControls(points) {
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([right, down]) =>
    points.reduce((far, point) => (right * point.x + down * point.y > right * far.x + down * far.y ? point : far)))
}

// On a phone the art and the panel share the window, every control stands clear
// of the art, the whole panel is drawn inside the window, and nothing scrolls.
// With `leans`, the panel also stays inside however it leans after a finger.
// Each tap waits for the panel to rest, 5 s on a slow CI runner.
export async function checkPhone(page, problems, { leans }) {
  const at = await phoneLayout(page)
  const { width: vw, height: vh } = at.viewport
  if (!at.coarse) throw new Error('knobs-resize: the phone has no coarse pointer, so its layout was not checked')
  const size = `${vw}×${vh}`
  const isUpright = vw < vh
  if (at.overflow.some((value) => value > 0)) problems.push(`on a ${size} phone the page scrolls ${at.overflow.join(' and ')}px`)
  const [art, panel, whole] = isUpright ? [at.art.height, at.height + 16, vh] : [at.art.width, at.width + 28, vw]
  if (Math.abs(art + panel - whole) > 1) problems.push(`on a ${size} phone the art's ${art}px and the panel's ${panel}px with its insets do not share the window`)
  if (isUpright && at.width !== vw - 16) problems.push(`on a ${size} phone the panel is ${at.width}px wide, not ${vw - 16}`)
  const clearOfArt = (point) => isUpright ? point.y > at.art.height : point.x > at.art.width
  const outside = at.points.filter((point) => !(clearOfArt(point) && point.x > 0 && point.x < vw && point.y > 0 && point.y < vh))
  if (at.points.length < 8 || outside.length) problems.push(`on a ${size} phone these controls were outside the window or over the art: ${outside.map((point) => point.name).join(', ')}`)
  const overhangs = [await panelOverhang(page)]
  for (const point of leans ? cornerControls(at.points) : []) {
    await page.touchscreen.tap(point.x, point.y)
    await restingPanel(page)
    overhangs.push(await panelOverhang(page))
  }
  const overhang = Math.max(...overhangs)
  if (!(overhang < 0)) problems.push(`on a ${size} phone the panel is drawn ${overhang.toFixed(1)}px past the window`)
  console.log(`knobs-resize: phone ${size}, room at the panel's edges ${(-overhang).toFixed(1)}px, panel ${at.width}×${at.height} beside ${art}px of art`)
}

// In a narrow window with a mouse the panel stands under the art, as wide as the
// insets allow, and every dial and switch is drawn inside the window below the
// art's box.
export async function checkNarrowWindow(page, problems) {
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
  if (layout.width !== vw - 52) problems.push(`in a ${vw}px window the panel opened ${layout.width}px wide, not ${vw - 52}`)
  if (Math.abs(layout.artHeight - (vh - layout.height - 52)) > 1)
    problems.push(`in a narrow window the art's box is ${layout.artHeight}px tall, not the ${vh - layout.height - 52}px above the panel`)
  const outside = []
  for (const name of layout.names) {
    const point = await anchorPoint(page, name)
    if (!point || point.x < 0 || point.x > vw || point.y < layout.artHeight || point.y > vh)
      outside.push(`${name} at ${point?.x.toFixed(0)},${point?.y.toFixed(0)}`)
  }
  if (layout.names.length < 8) problems.push(`in a narrow window the panel showed ${layout.names.length} controls, not 8`)
  if (outside.length) problems.push(`in a ${vw}×${vh} window these controls were drawn outside the window or over the art: ${outside.join(', ')}`)
  console.log(
    `knobs-resize: narrow window ${vw}×${vh}, panel ${layout.width}×${layout.height} under ${layout.artHeight}px of art, ${layout.names.length - outside.length} of ${layout.names.length} controls in view below it`,
  )
}
