// Plume flight hold — expiry held across the steps that end in a sample, and
// the lifetime law checked on every frame the pool expires flights.
//
// The pool retires a flight by the wall clock while a sample draws it at a
// pinned age, so a slow runner could reach the sample after the flight had
// gone: on CI's SwiftShader runner (runs 49942099316 and 50006918699,
// 2026-12-16 and 17) Restore's replay was retired before its sample, and
// the 0.5 s and 2 s samples took longer than the 7.2 s flight. With
// expiry held, early or late retirement is read from the frames the pool
// does expire: a flight leaves on the first unheld frame past its lifetime
// and on none before, which holds at any frame rate.
// Ownership: installFlightHold runs in the page and wraps each pool's expire
// once; installCloudProbe hands it every pool it sees; the Node helpers set
// and release the hold.
import { act } from './panelDriver.mjs'

// In the page.
export function installFlightHold() {
  const broken = []
  const lawful = new WeakSet()
  let holds = 0
  let heldPool = null
  window.__plumeLawful = ({ pool, values }) => {
    if (lawful.has(pool)) return
    lawful.add(pool)
    const expire = pool.expire
    pool.expire = (...args) => {
      const seconds = values.time.value
      const duration = values.duration.value
      window.__plumeBeforeExpire?.(seconds, duration)
      if (heldPool === pool) return
      const before = [...pool.flights]
      expire(...args)
      const live = new Set(pool.flights)
      for (const flight of before) {
        const over = seconds >= flight.clock + duration
        if (live.has(flight) === over && broken.length < 12) {
          broken.push({ law: over ? 'late' : 'early', age: seconds - flight.clock, duration })
        }
      }
    }
  }
  window.__plumeLifetimeBroken = () => broken
  window.__plumeHoldFlights = () => {
    if (holds === 0) {
      const pool = window.__plumeCloud()?.pool
      if (!pool) throw new Error('missing plume cloud')
      heldPool = pool
    }
    holds++
  }
  window.__plumeLetGoFlights = () => {
    if (holds === 0) throw new Error('no plume flight hold to let go')
    if (--holds === 0) heldPool = null
  }
}

export function holdFlights(page) {
  return page.evaluate(() => window.__plumeHoldFlights())
}

export function letGoFlights(page) {
  return page.evaluate(() => window.__plumeLetGoFlights())
}

export async function requireLifetimeLaw(page, name) {
  const broken = await page.evaluate(() => window.__plumeLifetimeBroken())
  if (broken.length > 0) throw new Error(`${name}: flights left before or after their lifetime: ${JSON.stringify(broken)}`)
}

// Holds expiry across work that ends in a sample: a flight released while
// a clause waits and reads would otherwise age out on a slow runner before
// its sample starts.
export async function whileHeld(page, work) {
  await holdFlights(page)
  try {
    return await work()
  } finally {
    await letGoFlights(page)
  }
}

// Restore pressed from the panel, its flights watched in the page. Each
// must stay in the pool, released after the press, until the oldest passes
// 60% of its lifetime; the frame that finds it there holds the pool before
// it expires anything, so a long gap between frames cannot retire the
// replay before the hold. Round trips from Node cannot sit between the
// release and the hold: on CI's runner the two before it took 5.4 s.
export async function restoreWatched(page, selector, work) {
  await page.evaluate(() => {
    const { pool, values } = window.__plumeCloud()
    const earlier = new Set(pool.flights)
    const pressed = values.time.value
    const watch = { flights: 0, early: [], stale: 0, held: false, error: null }
    let flights = []
    window.__plumeRestoreWatch = watch
    window.__plumeBeforeExpire = (seconds, duration) => {
      try {
        if (flights.length === 0 && window.__plumeAllReleased()) {
          flights = pool.flights.filter((flight) => !earlier.has(flight))
          watch.flights = flights.length
          watch.stale = flights.filter((flight) => flight.clock < pressed).length
        }
        const live = new Set(pool.flights)
        for (const flight of flights) if (!live.has(flight)) watch.early.push(seconds - flight.clock)
        const oldest = Math.min(...flights.map((flight) => flight.clock))
        if (flights.length > 0 && watch.early.length === 0 && seconds - oldest >= duration * 0.6) {
          window.__plumeHoldFlights()
          watch.held = true
        }
      } catch (error) {
        watch.error = String(error)
      }
      if (watch.held || watch.early.length > 0 || watch.error) window.__plumeBeforeExpire = null
    }
  })
  try {
    await act(page, selector)
    await page.waitForFunction(() => window.__plumeBeforeExpire === null, { timeout: 30_000, polling: 100 })
      .catch(() => {})
    const watch = await page.evaluate(() => window.__plumeRestoreWatch)
    if (watch.flights === 0) throw new Error(`Restore released no new flights in 30 s: ${JSON.stringify(watch)}`)
    if (!watch.held || watch.stale > 0) {
      throw new Error(`Restore's flights did not live out their lifetime from the press: ${JSON.stringify(watch)}`)
    }
    return await work()
  } finally {
    const held = await page.evaluate(() => {
      window.__plumeBeforeExpire = null
      return window.__plumeRestoreWatch.held
    })
    if (held) await letGoFlights(page)
  }
}
