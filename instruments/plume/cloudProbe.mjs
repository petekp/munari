// The plume cloud probe — the in-page view of the grain pool, and the
// samplers probe:plume reads flights with.
//
// A grain's state lives only on the GPU and in the pool's buffers, so every
// clause reads it through these: the live release clocks, the grains that
// draw opaque on their own, and a frame drawn at a pinned particle clock.
// Ownership: the scene publishes the pool on window.__plumePool; this module
// reads it; run.mjs owns the assertions.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { installReader } from './canvasReader.mjs'

export const artifactDirectory = process.env.PLUME_ARTIFACT_DIR

// In the page: the grain pool the scene publishes, and the release clock of
// every live grain in it.
export function installCloudProbe() {
  window.__plumeCloud = () => window.__plumePool ?? null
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

export async function sampleFlight(page, age, name, isolate = false) {
  await installReader(page)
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
      if (age < values.duration.value) throw new Error(`no released ink to sample for ${name}`)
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
    const fullDraw = draw()
    const actualAge = values.time.value - release

    // Every sprite is drawn in this same task as the full frame, at the
    // same particle age, as the synchronous WebGL read did.
    const spriteDraws = []
    try {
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
    return { age: actualAge, ...full, sprites, otherGrains, png }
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
