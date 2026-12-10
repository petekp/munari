// review-notes still-pointer check — a Surface that moves under a pointer
// that does not. It holds the pointer on a point of Mara's textarea and turns
// the wheel through the scene graph, with no pointer event, from the -116° pose
// to the -132° pose, where the spout covers the point. A press there must not
// focus the note. Turned back, a press must. A walk that kept a mesh's hits
// while the pointer stood still fails here (FAULT=pointer-only).
import assert from 'node:assert/strict'

const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function stillPointer(page, { turnTo, candidates, area }) {
  const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())))
  const holdAt = async angle => { await page.evaluate(a => window.__occ.holdWheel(a), angle); await frame(); await frame() }
  const turnHeld = async (from, to) => { for (let s = 1; s <= 30; s++) { await page.evaluate(a => window.__occ.holdWheel(a), from + (to - from) * s / 30); await frame() } await sleep(200) }
  await turnTo(-132)
  const coveredAngle = await page.evaluate(() => window.__occ.wheelAngle())
  await turnTo(-116)
  const clearAngle = await page.evaluate(() => window.__occ.wheelAngle())
  await holdAt(coveredAngle)
  const points = await page.evaluate(list => list.map(([u, v]) => window.__occ.project(u, v)), candidates)
  const atCovered = await page.evaluate(ps => ps.map(p => window.__occ.coverAt(p.x, p.y)), points)
  await holdAt(clearAngle)
  const atClear = await page.evaluate(ps => ps.map(p => window.__occ.coverAt(p.x, p.y)), points)
  const inArea = c => c.onMara && c.uv[0] > area.u0 && c.uv[0] < area.u1 && c.uv[1] > area.v0 && c.uv[1] < area.v1
  const k = points.findIndex((_, i) => inArea(atCovered[i]) && atCovered[i].covered && inArea(atClear[i]) && !atClear[i].covered)
  assert.ok(k >= 0, "no screen point lies on Mara's textarea at both poses, covered at -132° and clear at -116°")
  const p = points[k]
  await page.evaluate(() => window.__occ.blur())
  await page.mouse.move(p.x, p.y)
  await sleep(300)
  await turnHeld(clearAngle, coveredAngle)
  const covered = await page.evaluate(p => window.__occ.coverAt(p.x, p.y), p)
  await page.mouse.down()
  await page.mouse.up()
  await sleep(250)
  const coveredFocused = await page.evaluate(() => window.__occ.maraFocused())
  await page.evaluate(() => window.__occ.blur())
  await turnHeld(coveredAngle, clearAngle)
  const clear = await page.evaluate(p => window.__occ.coverAt(p.x, p.y), p)
  await page.mouse.down()
  await page.mouse.up()
  await sleep(250)
  const clearFocused = await page.evaluate(() => window.__occ.maraFocused())
  await page.evaluate(() => window.__occ.holdWheel(null))
  return {
    point: [Math.round(p.x), Math.round(p.y)],
    covered: { covered: covered.covered, focused: coveredFocused },
    clear: { covered: clear.covered, focused: clearFocused },
  }
}
