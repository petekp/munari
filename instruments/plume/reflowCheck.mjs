// Plume gate reflow clause — smoke already in flight stays where it left
// when later typing reflows the text. run.mjs types the first word.
import { inFlightCentroid } from './cloudProbe.mjs'
import { holdFlights, letGoFlights } from './flightHold.mjs'

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

// Smoke in flight, measured 2026-12-15 on the M2: typing more on the same
// line moved a word's smoke +42 to +44 px, and starting a new line moved it
// -38.9 px, because grains sampled the live capture and took their homes
// from the current anchors. Both frames here are drawn at one particle clock
// and one draft, so only a moved grain home or moved ink can move the
// centroid; a frame copies the canvas bytes as sampleFlight does.
const REFLOW_LIMIT = 1

// The caller has typed one word and waited for it to leave for the pool.
export async function verifyReflow(page) {
  await holdFlights(page)
  try {
    return await measureReflow(page)
  } finally {
    await letGoFlights(page)
  }
}

async function measureReflow(page) {
  const pinned = await page.evaluate(() => new Promise((resolve) => {
    const { values } = window.__plumeCloud()
    const release = window.__plumeLive().releases.reduce((high, value) => Math.max(high, value), -Infinity)
    const tick = () => {
      if (values.time.value >= release + 0.5) resolve({ time: release + 0.5, draft: values.draft.value.toArray() })
      else requestAnimationFrame(tick)
    }
    tick()
  }))
  const anchorOf = () => page.$eval('.plume-mirror .plume-word', (word) => {
    const rect = word.getBoundingClientRect()
    return { x: rect.x, y: rect.y }
  })
  const settle = () => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)))
  const start = await inFlightCentroid(page, pinned)
  const startAnchor = await anchorOf()
  await page.keyboard.type(' and more', { delay: 12 })
  await settle()
  const sameLine = await inFlightCentroid(page, pinned)
  const sameLineAnchor = await anchorOf()
  await page.keyboard.type('\nnew line', { delay: 12 })
  await settle()
  const newLine = await inFlightCentroid(page, pinned)
  const newLineAnchor = await anchorOf()
  const moved = (from, to) => Math.hypot(to.x - from.x, to.y - from.y)
  const measured = { start, sameLine, newLine, startAnchor, sameLineAnchor, newLineAnchor }
  const reflowed = start.weight > 0 && moved(startAnchor, sameLineAnchor) > 10 && moved(sameLineAnchor, newLineAnchor) > 10
  if (!reflowed) {
    // What was in the air: a released word with no flight pins the clock at
    // -Infinity, and a flight over an empty atlas copy draws nothing.
    measured.pinnedTime = String(pinned.time)
    measured.air = await page.evaluate(async () => {
      const { pool, values } = window.__plumeCloud()
      const live = window.__plumeLive()
      const opaque = await window.__plumeOpaqueGrains(window.__r3f.gl, pool, live.slots)
      return {
        time: values.time.value,
        flights: pool.flights.map(({ unitId, releaseAt, clock, grains }) => ({ unitId, releaseAt, clock, grains })),
        liveGrains: live.slots.length,
        opaqueGrains: opaque.length,
      }
    })
  }
  requireThat(reflowed, `the edits did not reflow the word in flight: ${JSON.stringify(measured)}`)
  requireThat(moved(start, sameLine) < REFLOW_LIMIT && moved(start, newLine) < REFLOW_LIMIT,
    `smoke in flight moved when the text reflowed: ${JSON.stringify(measured)}`)
  return { sameLine: moved(start, sameLine), newLine: moved(start, newLine) }
}
