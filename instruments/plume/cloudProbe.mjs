// The plume cloud probe — the in-page view of the grain pool, and the
// samplers probe:plume reads flights with.
//
// A grain's state lives only on the GPU and in the pool's buffers, so every
// clause reads it through these: the live release clocks, the grains that
// draw opaque on their own, and a frame drawn at a pinned particle clock.
// Ownership: the scene publishes the pool on window.__plumePool; this module
// reads it; the gate entries and their clause modules own the assertions.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { installReader } from './canvasReader.mjs'

export const artifactDirectory = process.env.PLUME_ARTIFACT_DIR

// In the page: the grain pool the scene publishes, and the release clock of
// every live grain in it.
export function installCloudProbe() {
  // The latest calls that took flights from a pool, so a sample that finds
  // no ink can name what took it, and how many pools the scene has made.
  const retired = []
  const watched = new WeakSet()
  let pools = 0
  const watch = (pool) => {
    if (watched.has(pool)) return
    watched.add(pool)
    pools++
    for (const method of ['expire', 'retireRearmed', 'retireAll', 'release']) {
      const original = pool[method]
      pool[method] = (...args) => {
        const before = pool.flights.length
        const result = original(...args)
        if (pool.flights.length < before) {
          retired.push({ method, at: performance.now() / 1000, pool: pools, before, after: pool.flights.length })
          if (retired.length > 12) retired.shift()
        }
        return result
      }
    }
  }
  window.__plumeCloud = () => {
    const cloud = window.__plumePool ?? null
    if (cloud) watch(cloud.pool)
    return cloud
  }
  window.__plumeRetired = () => ({ pools, retired })
  // The pool retires a flight by the wall clock, while a sample draws it at
  // a pinned particle age. On CI's SwiftShader runners, measured 2026-12-16,
  // the 0.5 s and 2 s samples took longer than the 7.2 s flight, so the 4 s
  // sample found no flight, and typing in the reflow clause outlasted its
  // smoke. A held pool retires nothing until every hold is let go.
  let holds = 0
  // The pool whose expiry is held: a let-go restores that pool, even if
  // the scene has made another since.
  let held = null
  window.__plumeHoldFlights = () => {
    if (holds === 0) {
      const pool = window.__plumeCloud()?.pool
      if (!pool) throw new Error('missing plume cloud')
      held = { pool, expire: pool.expire }
      pool.expire = () => {}
    }
    holds++
  }
  window.__plumeLetGoFlights = () => {
    if (holds === 0) throw new Error('no plume flight hold to let go')
    if (--holds === 0) {
      held.pool.expire = held.expire
      held = null
    }
  }
  window.__plumeLive = () => {
    const cloud = window.__plumeCloud()
    const releases = []
    const slots = []
    cloud?.pool.pageMeshes.forEach((mesh, page) => {
      const values = mesh.geometry.getAttribute('aRelease').array
      for (let slot = 0; slot < mesh.geometry.instanceCount; slot++) {
        if (values[slot] >= 1e8) continue
        releases.push(values[slot])
        slots.push([page, slot])
      }
    })
    return { releases, slots }
  }
  // Grains of the flights released for the text on the page, as [page,
  // slot]. A deleted unit keeps its smoke, so the pool can also hold older
  // flights that this text never released.
  window.__plumeTextSlots = () => {
    const cloud = window.__plumeCloud()
    if (!cloud) return []
    const ids = new Set([...document.querySelectorAll('.plume-capture [data-munari-anchor]')]
      .map((word) => word.getAttribute('data-munari-anchor')))
    const pageSize = cloud.pool.pageMeshes[0].geometry.getAttribute('aRelease').count
    const slots = []
    for (const flight of cloud.pool.flights) {
      if (!ids.has(flight.unitId) || !flight.slots) continue
      for (let slot = flight.slots.start; slot < flight.slots.end; slot++) {
        slots.push([Math.floor(slot / pageSize), slot % pageSize])
      }
    }
    return slots
  }
  // Live grains whose ink texel in the atlas is nearly opaque, as
  // [page, slot]. A grain's ink v counts atlas rows from the top on both
  // backends (plumeAtlas.ts); readRenderTargetPixelsAsync reads WebGL rows
  // from the bottom.
  window.__plumeOpaqueGrains = async (renderer, pool, slots) => {
    const atlas = pool.atlas
    const size = atlas.width
    const rowsFromTop = renderer.backend.isWebGPUBackend
    const inkOf = ([page, slot]) => {
      const ink = pool.pageMeshes[page].geometry.getAttribute('aInk')
      const row = Math.min(size - 1, Math.floor(ink.getY(slot) * size))
      return [Math.min(size - 1, Math.floor(ink.getX(slot) * size)), rowsFromTop ? row : size - 1 - row]
    }
    let low = size
    let high = 0
    for (const grain of slots) {
      const [, row] = inkOf(grain)
      low = Math.min(low, row)
      high = Math.max(high, row + 1)
    }
    if (high <= low) return []
    const texels = await renderer.readRenderTargetPixelsAsync(atlas, 0, low, size, high - low)
    return slots.filter((grain) => {
      const [x, row] = inkOf(grain)
      return texels[((row - low) * size + x) * 4 + 3] >= 240
    })
  }
  // One single-grain mesh per sampled grain, drawn alone with the pool's
  // material. They join the scene hidden only after a completing draw has
  // built their pipelines.
  window.__plumeSoloGrains = (cloud, candidates, limit) => {
    const sampled = []
    const count = Math.min(limit, candidates.length)
    for (let index = 0; index < count; index++) {
      const [page, slot] = candidates[Math.floor(index * candidates.length / count)]
      const source = cloud.pool.pageMeshes[page]
      const geometry = new source.geometry.constructor()
      geometry.setAttribute('position', source.geometry.getAttribute('position'))
      geometry.setIndex(source.geometry.index)
      for (const name of ['aHome', 'aInk', 'aSeed', 'aRelease']) {
        const attribute = source.geometry.getAttribute(name)
        geometry.setAttribute(name, new attribute.constructor(
          attribute.array.slice(slot * attribute.itemSize, (slot + 1) * attribute.itemSize), attribute.itemSize))
      }
      geometry.instanceCount = 1
      geometry.boundingSphere = source.geometry.boundingSphere
      const mesh = new source.constructor(geometry, cloud.material)
      mesh.frustumCulled = false
      cloud.pool.group.add(mesh)
      sampled.push({ cell: page * 1e6 + slot, mesh })
    }
    return sampled
  }
  window.__plumeAllReleased = () => {
    const cloud = window.__plumeCloud()
    const ids = [...document.querySelectorAll('.plume-capture [data-munari-anchor]')]
      .map((word) => word.getAttribute('data-munari-anchor'))
    return Boolean(cloud) && ids.length > 0 && ids.every((id) => cloud.pool.releasedAt(id) !== undefined)
  }
}

export function holdFlights(page) {
  return page.evaluate(() => window.__plumeHoldFlights())
}

export function letGoFlights(page) {
  return page.evaluate(() => window.__plumeLetGoFlights())
}

const started = performance.now()

export async function sampleFlight(page, age, name, isolate = false) {
  // A runner slower than the M2 shows here which clause took the time.
  console.log(`plume sample: ${name} at ${((performance.now() - started) / 1000).toFixed(1)}s`)
  await installReader(page)
  await holdFlights(page)
  try {
    return await sampleHeldFlight(page, age, name, isolate)
  } finally {
    await letGoFlights(page)
  }
}

async function sampleHeldFlight(page, age, name, isolate) {
  const sample = await page.evaluate(async ({ age, name, isolate, image }) => {
    const state = window.__r3f
    const cloud = window.__plumeCloud()
    if (!cloud) throw new Error('missing plume cloud')
    const { values, pool } = cloud
    const live = window.__plumeLive()
    let release = live.releases.reduce((high, value) => Math.max(high, value), -Infinity)
    if (!Number.isFinite(release)) {
      // The pool retires a flight once its lifetime ends, so a sample past
      // that lifetime finds no clock; any time from now on is past it.
      if (age < values.duration.value) {
        throw new Error(`no released ink to sample for ${name}: ${JSON.stringify({ time: values.time.value,
          ...window.__plumeRetired() })}`)
      }
      release = values.time.value - age
    }
    const renderer = state.gl
    const textSlots = isolate ? window.__plumeTextSlots() : []
    const otherGrains = live.slots.length - textSlots.length
    const candidates = isolate ? await window.__plumeOpaqueGrains(renderer, pool, textSlots) : []
    await new Promise((resolve, reject) => {
      const deadline = performance.now() + 12_000
      const tick = () => {
        if (values.time.value >= release + age) resolve()
        else if (performance.now() >= deadline) reject(new Error(`no frame at plume age ${age}s`))
        else requestAnimationFrame(tick)
      }
      tick()
    })

    const sampled = window.__plumeSoloGrains(cloud, candidates, 16)
    await window.__plumeDrawUntilComplete(renderer, state.scene, state.camera)
    for (const { mesh } of sampled) mesh.visible = false
    const width = renderer.domElement.width
    const height = renderer.domElement.height
    if (width <= 0 || height <= 0) throw new Error('unreadable plume framebuffer')
    const draw = () => window.__plumeDraw(renderer, state.scene, state.camera)
    const read = async (pending) => {
      const pixels = await pending()
      // A lost WebGL context fails the read itself; a lost WebGPU device
      // rejects the buffer mapping.
      if (window.__plumeGpuErrors() !== 0) {
        throw new Error('plume framebuffer read failed')
      }
      let visible = 0
      let totalAlpha = 0
      let alphaViolations = 0
      const sum = [0, 0, 0, 0]
      let minX = width
      let maxX = -1
      let minY = height
      let maxY = -1
      for (let pixel = 0; pixel < width * height; pixel++) {
        const alpha = pixels[pixel * 4 + 3]
        totalAlpha += alpha
        if (Math.max(pixels[pixel * 4], pixels[pixel * 4 + 1], pixels[pixel * 4 + 2]) > alpha + 1) {
          alphaViolations++
        }
        if (alpha < 8) continue
        visible++
        for (let channel = 0; channel < 4; channel++) sum[channel] += pixels[pixel * 4 + channel]
        const x = pixel % width
        const y = Math.floor(pixel / width)
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
      return { pixels, visible, totalAlpha, alphaViolations, sum,
        width: maxX - minX + 1, height: maxY - minY + 1 }
    }
    // Drawn at the pinned age, as inFlightCentroid draws, so a slow runner
    // that passed it still samples the same moment of the flight.
    const time = values.time.value
    // Every sprite is drawn in this same task as the full frame, at the
    // same particle age, as the synchronous WebGL read did.
    const spriteDraws = []
    let fullDraw
    try {
      values.time.value = release + age
      fullDraw = draw()
      for (const page of pool.pageMeshes) page.visible = false
      for (const { cell, mesh } of sampled) {
        mesh.visible = true
        spriteDraws.push({ cell, pending: draw() })
        mesh.visible = false
      }
    } finally {
      for (const page of pool.pageMeshes) page.visible = true
      for (const { mesh } of sampled) {
        pool.group.remove(mesh)
        mesh.geometry.dispose()
      }
      values.time.value = time
      renderer.render(state.scene, state.camera)
    }
    const { pixels, ...full } = await read(fullDraw)
    let png
    if (image) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const paint = canvas.getContext('2d')
      const data = paint.createImageData(width, height)
      for (let y = 0; y < height; y++) {
        const from = (height - y - 1) * width * 4
        // Canvas ImageData wants straight alpha; the canvas stores the
        // premultiplied color that actually blends over the native page.
        for (let x = 0; x < width; x++) {
          const source = from + x * 4
          const destination = (y * width + x) * 4
          const alpha = pixels[source + 3]
          for (let channel = 0; channel < 3; channel++) {
            data.data[destination + channel] = alpha ? Math.min(255, pixels[source + channel] * 255 / alpha) : 0
          }
          data.data[destination + 3] = alpha
        }
      }
      paint.putImageData(data, 0, 0)
      png = canvas.toDataURL('image/png').split(',')[1]
    }

    const sprites = []
    for (const { cell, pending } of spriteDraws) {
      const { pixels: _pixels, ...sprite } = await read(pending)
      if (sprite.visible >= 2) sprites.push({ ...sprite, cell })
    }
    return { age, ...full, sprites, otherGrains, png }
  }, { age, name, isolate, image: Boolean(artifactDirectory) })
  if (artifactDirectory) {
    await mkdir(artifactDirectory, { recursive: true })
    await writeFile(path.join(artifactDirectory, `${name}-particles.png`), Buffer.from(sample.png, 'base64'))
    await page.screenshot({ path: path.join(artifactDirectory, `${name}-page.png`) })
  }
  delete sample.png
  return sample
}

export function inFlightCentroid(page, pinned) {
  return page.evaluate(async (pinned) => {
    const state = window.__r3f
    const { values } = window.__plumeCloud()
    await window.__plumeDrawUntilComplete(state.gl, state.scene, state.camera)
    const time = values.time.value
    const draft = values.draft.value.toArray()
    values.time.value = pinned.time
    values.draft.value.fromArray(pinned.draft)
    const pending = window.__plumeDraw(state.gl, state.scene, state.camera)
    values.time.value = time
    values.draft.value.fromArray(draft)
    const pixels = await pending()
    const { width, height } = state.gl.domElement
    let weight = 0
    let x = 0
    let y = 0
    for (let pixel = 0; pixel < width * height; pixel++) {
      const alpha = pixels[pixel * 4 + 3]
      if (alpha < 8) continue
      weight += alpha
      x += (pixel % width) * alpha
      y += Math.floor(pixel / width) * alpha
    }
    return { x: x / weight, y: y / weight, weight }
  }, pinned)
}

// Every flight stays up while it is younger than its lifetime. Checked with
// frames drawing and no hold, until the oldest flight passes 60% of the
// lifetime: the samples after this hold the pool, so they cannot see a
// flight retired early.
export async function requireFlightsLive(page) {
  const lifetime = await page.evaluate(() => new Promise((resolve) => {
    const { pool, values } = window.__plumeCloud()
    const count = pool.flights.length
    const oldest = Math.min(...pool.flights.map((flight) => flight.clock))
    const tick = () => {
      const age = values.time.value - oldest
      if (age >= values.duration.value * 0.6 || pool.flights.length < count) {
        resolve({ count, left: pool.flights.length, age, duration: values.duration.value })
      } else requestAnimationFrame(tick)
    }
    tick()
  }))
  if (lifetime.count === 0 || lifetime.left !== lifetime.count) {
    throw new Error(`flights retired before their lifetime ended: ${JSON.stringify(lifetime)}`)
  }
}

// The pool retires every flight and the particle clock stops: the scene
// draws only while smoke is up. Draws 20 ms apart; still for 300 ms counts.
export async function requireStoppedCloud(page, name) {
  const loop = await page.evaluate(() => new Promise((resolve) => {
    const { pool, values } = window.__plumeCloud()
    const start = performance.now()
    let time = values.time.value
    let since = start
    const tick = () => {
      const now = performance.now()
      if (values.time.value !== time) [time, since] = [values.time.value, now]
      const stopped = pool.flights.length === 0 && now - since >= 300
      if (stopped || now - start >= 3000) resolve({ stopped, flights: pool.flights.length, still: Math.round(now - since) })
      else setTimeout(tick, 20)
    }
    tick()
  }))
  if (!loop.stopped) throw new Error(`${name}: the pool kept flights or the particle loop kept running after the ink vanished: ${JSON.stringify(loop)}`)
}

export function readCloud(page) {
  return page.evaluate(() => {
    const cloud = window.__plumeCloud()
    if (!cloud) return null
    const { releases } = window.__plumeLive()
    return {
      // The pool is allocated once: its first page stands for all of them.
      geometry: cloud.pool.pageMeshes[0].geometry.uuid,
      first: releases.reduce((low, value) => Math.min(low, value), Infinity),
      last: releases.reduce((high, value) => Math.max(high, value), -Infinity),
      count: releases.length,
      clocks: new Set(releases).size,
      time: cloud.values.time.value,
    }
  })
}

// Every word on the page has left for the pool at its current release time.
export async function waitForCloud(page) {
  await page.waitForFunction(() => window.__plumeAllReleased(), { timeout: 15_000 })
}

// A Restore retires the smoke in the air and releases every word again.
export async function waitForReplay(page, previous, timeout) {
  await page.waitForFunction((previous) => {
    const { releases } = window.__plumeLive()
    return window.__plumeAllReleased() && releases.length > 0 && releases.every((value) => value > previous + 1)
  }, { timeout }, previous)
}
