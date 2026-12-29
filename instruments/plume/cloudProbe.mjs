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
import { requireLifetimeLaw, whileHeld } from './flightHold.mjs'

export const artifactDirectory = process.env.PLUME_ARTIFACT_DIR

// In the page: the grain pool the scene publishes, and the release clock of
// every live grain in it.
export function installCloudProbe() {
  // The latest calls that took flights from a pool, so a sample that finds
  // no ink can name what took it, and how many pools the scene has made.
  const retired = []
  const lastCalls = {}
  const watched = new WeakSet()
  let pools = 0
  const watch = (pool) => {
    if (watched.has(pool)) return
    watched.add(pool)
    const number = ++pools
    for (const method of ['expire', 'retireRearmed', 'retireAll', 'release']) {
      const original = pool[method]
      pool[method] = (...args) => {
        const before = pool.flights.length
        lastCalls[method] = performance.now() / 1000
        const result = original(...args)
        if (pool.flights.length < before) {
          retired.push({ method, at: performance.now() / 1000, pool: number, before, after: pool.flights.length })
          if (retired.length > 12) retired.shift()
        }
        return result
      }
    }
  }
  window.__plumeCloud = () => {
    const cloud = window.__plumePool ?? null
    if (cloud) {
      watch(cloud.pool)
      window.__plumeLawful(cloud)
    }
    return cloud
  }
  window.__plumeRetired = () => ({ pools, retired, lastCalls, now: performance.now() / 1000 })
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
  // The pool retires a flight once its lifetime ends, so a sample past that
  // lifetime finds no clock; any time from now on is past it.
  window.__plumeNewestRelease = (live, age, name) => {
    const { values } = window.__plumeCloud()
    const newest = live.releases.reduce((high, value) => Math.max(high, value), -Infinity)
    if (Number.isFinite(newest)) return newest
    if (age < values.duration.value) {
      throw new Error(`no released ink to sample for ${name}: ${JSON.stringify({ time: values.time.value,
        ...window.__plumeRetired() })}`)
    }
    return values.time.value - age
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

const started = performance.now()

export function sampleFlight(page, age, name, isolate = false) {
  return drawSample(page, age, name, isolate, false)
}

// The flights in the air drawn as if every grain had left with the latest
// one, as a Restore releases a whole text at once. Typed text leaves word by
// word, so at a pinned age its earlier words have spread further: at Chrome
// CPU throttle 4 on the M2 (2026-12-17) the same typed sentence drew 34,776
// and 42,979 px at 0.5 s against its replay's 28,646 px every time.
export function sampleAlignedFlight(page, age, name) {
  return drawSample(page, age, name, false, true)
}

function drawSample(page, age, name, isolate, align) {
  // A runner slower than the M2 shows here which clause took the time.
  console.log(`plume sample: ${name} at ${((performance.now() - started) / 1000).toFixed(1)}s`)
  return whileHeld(page, async () => {
    await installReader(page)
    return sampleHeldFlight(page, age, name, isolate, align)
  })
}

async function sampleHeldFlight(page, age, name, isolate, align) {
  const sample = await page.evaluate(async ({ age, name, isolate, align, image }) => {
    const state = window.__r3f
    const cloud = window.__plumeCloud()
    if (!cloud) throw new Error('missing plume cloud')
    const { values, pool } = cloud
    const live = window.__plumeLive()
    const release = window.__plumeNewestRelease(live, age, name)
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
    const upload = (attribute) => {
      attribute.clearUpdateRanges()
      attribute.needsUpdate = true
    }
    const shifted = align ? pool.pageMeshes.map((mesh) => {
      const clocks = mesh.geometry.getAttribute('aRelease')
      const saved = clocks.array.slice()
      clocks.array.forEach((clock, slot) => { if (clock < 1e8) clocks.array[slot] = release })
      upload(clocks)
      return { clocks, saved }
    }) : []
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
      for (const { clocks, saved } of shifted) {
        clocks.array.set(saved)
        upload(clocks)
      }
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
  }, { age, name, isolate, align, image: Boolean(artifactDirectory) })
  if (artifactDirectory) {
    await mkdir(artifactDirectory, { recursive: true })
    await writeFile(path.join(artifactDirectory, `${name}-particles.png`), Buffer.from(sample.png, 'base64'))
    await capturePage(page, name)
  }
  delete sample.png
  return sample
}

export async function capturePage(page, name) {
  if (!artifactDirectory) return
  await mkdir(artifactDirectory, { recursive: true })
  await page.screenshot({ path: path.join(artifactDirectory, `${name}-page.png`) })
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

// The pool retires every flight and the particle clock stops: the scene
// draws only while smoke is up. Checked 20 ms apart, 300 ms with an empty
// pool, the clock still and no frame requested counts as stopped.
// react-three-fiber keeps internal.frames above 0 between frames while a
// frame callback asks for the next; on the M2's efficiency cores
// (2026-12-17) a planted loop that never stopped passed a check of the clock
// alone. When the pool empties is the lifetime law's to judge
// (flightHold.mjs), so the pool has 10 s to show a frame; on those cores the
// first frame after a hold let go came more than 3 s after the check began.
// The 3 s to stop run from the frame the pool empties.
export async function requireStoppedCloud(page, name) {
  const loop = await page.evaluate(() => new Promise((resolve) => {
    const { pool, values } = window.__plumeCloud()
    const start = performance.now()
    let time = values.time.value
    let since = start
    let emptied = null
    const tick = () => {
      const now = performance.now()
      const root = window.__r3f?.get()
      const requested = root?.internal.frames > 0 || root?.frameloop === 'always'
      if (values.time.value !== time || requested || pool.flights.length > 0) [time, since] = [values.time.value, now]
      if (emptied === null && pool.flights.length === 0) emptied = now
      const stopped = emptied !== null && now - since >= 300
      const late = emptied === null ? now - start >= 10_000 : now - emptied >= 3000
      if (stopped || late) {
        const state = { stopped, flights: pool.flights.length, still: Math.round(now - since),
          emptied: emptied === null ? null : Math.round(emptied - start),
          sameCloud: window.__plumeCloud()?.pool === pool, frameloop: window.__r3f?.get().frameloop,
          hidden: document.hidden, words: document.querySelectorAll('.plume-mirror .plume-word').length }
        resolve(stopped ? state : { ...state, ...window.__plumeRetired() })
      }
      else setTimeout(tick, 20)
    }
    tick()
  }))
  if (!loop.stopped) throw new Error(`${name}: the pool kept flights or the particle loop kept running after the ink vanished: ${JSON.stringify(loop)}`)
  await requireLifetimeLaw(page, name)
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
      // Smoke of deleted text can still be in the air, and its amount depends
      // on when the pool is read, so only live grains of this text count.
      count: window.__plumeTextSlots().filter(([page, slot]) =>
        cloud.pool.pageMeshes[page].geometry.getAttribute('aRelease').array[slot] < 1e8).length,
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
  }, { timeout }, previous).catch(async () => {
    const state = await page.evaluate(() => ({
      value: document.querySelector('textarea.plume-input')?.value,
      phases: [...document.querySelectorAll('.plume-mirror .plume-word')].map((word) => word.dataset.phase),
      releases: window.__plumeLive().releases,
      allReleased: window.__plumeAllReleased(),
    }))
    throw new Error(`Restore did not replay every word after ${previous}: ${JSON.stringify(state)}`)
  })
}
