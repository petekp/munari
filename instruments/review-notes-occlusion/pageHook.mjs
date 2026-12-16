// review-notes occlusion page hook — the probe's view of the scene, installed
// before the lab loads (evaluateOnNewDocument). It finds the R3F root, the
// note meshes and the teapot body, answers which mesh the scene geometry puts
// nearest at a point, meters the body's raycast, holds the wheel at an angle
// with no pointer event, and switches the paired cost arms. Puppeteer sends
// the function's text, so it closes over nothing outside itself.
export const hook = (fault) => {
  const roots = new Set()
  let plainRaycast = null
  let forgetEachFrame = fault === 'every-frame'
  const forget = () => {
    if (forgetEachFrame) window.__occlusionForget?.()
    requestAnimationFrame(forget)
  }
  requestAnimationFrame(forget)
  Object.defineProperty(Object.prototype, '__r3f', {
    configurable: true,
    set(value) {
      Object.defineProperty(this, '__r3f', { value, writable: true, configurable: true, enumerable: false })
      if (value && value.root) roots.add(value.root)
    },
  })
  const meshProto = () => {
    for (const root of roots) {
      let found = null
      root.getState().scene.traverse(o => { if (!found && o.isMesh) found = o })
      if (found) {
        let p = Object.getPrototypeOf(found)
        while (p && p.constructor.name !== 'Mesh') p = Object.getPrototypeOf(p)
        plainRaycast ??= p.raycast
        return p
      }
    }
    return null
  }
  const state = () => { for (const root of roots) { const s = root.getState(); if (s.scene.getObjectsByProperty('isMesh', true).length > 4) return s } return null }
  const visibleChain = o => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true }
  const notes = () => { const s = state(); return s ? s.scene.getObjectsByProperty('isMesh', true).filter(m => m.geometry?.parameters?.width === 232 && m.geometry?.parameters?.height === 136) : [] }
  const ndcOf = (s, x, y) => { const r = s.gl.domElement.getBoundingClientRect(); const v = s.pointer.clone(); v.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1); return v }
  const hitsAt = (x, y) => {
    const s = state(), proto = meshProto()
    s.raycaster.setFromCamera(ndcOf(s, x, y), s.camera)
    s.raycaster.layers.mask = 0xffffffff
    const hits = []
    s.scene.traverse(o => {
      if (!o.isMesh || !visibleChain(o)) return
      const materials = Array.isArray(o.material) ? o.material : [o.material]
      if (!materials.some(m => m && m.visible)) return
      const own = o.raycast !== proto.raycast
      const local = []
      plainRaycast.call(o, s.raycaster, local)
      for (const h of local) hits.push({ object: o, distance: h.distance, uv: h.uv, own })
    })
    return hits.sort((a, b) => a.distance - b.distance)
  }
  const teapotBody = () => {
    let body = null, most = 0
    state().scene.traverse(o => { if (o.isMesh && o.geometry?.type === 'LatheGeometry' && o.geometry.index && o.geometry.index.count > most) { most = o.geometry.index.count; body = o } })
    return body
  }
  const project = (mesh, u, v) => {
    const s = state(), uv = mesh.geometry.attributes.uv, pos = mesh.geometry.attributes.position
    let best = 0, bestD = Infinity
    for (let i = 0; i < uv.count; i++) { const d = (uv.getX(i) - u) ** 2 + (uv.getY(i) - v) ** 2; if (d < bestD) { bestD = d; best = i } }
    const point = mesh.localToWorld(s.camera.position.clone().set(pos.getX(best), pos.getY(best), pos.getZ(best))).project(s.camera)
    const r = s.gl.domElement.getBoundingClientRect()
    return { x: r.left + (point.x + 1) * r.width / 2, y: r.top + (1 - point.y) * r.height / 2 }
  }
  window.__occ = {
    ready: () => notes().length === 2 && state() !== null && meshProto() !== null,
    notes: () => notes().length,
    coverOptOut(x, y, on) {
      const hits = hitsAt(x, y), mara = window.__occMara, onMara = hits.find(h => h.object === mara)
      const blocker = onMara && hits.find(h => h.distance < onMara.distance && !h.own)
      if (!blocker) return false
      if (on) blocker.object.raycast = () => {}
      else delete blocker.object.raycast
      window.__occOptedOut = blocker.object
      return true
    },
    restoreOptOut() { if (window.__occOptedOut) delete window.__occOptedOut.raycast },
    // Meters the body through the Mesh prototype, so the body keeps three's own
    // raycast and the walk may still reuse its hits.
    meter(on) {
      const body = teapotBody(), proto = meshProto()
      window.__occMeter = { calls: 0, ms: 0 }
      if (!on) { proto.raycast = plainRaycast; return }
      proto.raycast = function (raycaster, hits) {
        if (this !== body) return plainRaycast.call(this, raycaster, hits)
        const t = performance.now()
        plainRaycast.call(this, raycaster, hits)
        window.__occMeter.ms += performance.now() - t
        window.__occMeter.calls++
      }
    },
    patched: () => window.__occlusionForget instanceof Function,
    arm(name) { forgetEachFrame = fault === 'every-frame' || name === 'every-frame' },
    wheelAngle: () => teapotBody().parent.rotation.y,
    // Sets the turntable's angle and ignores the scene's own writes until
    // released with null, so the wheel turns with no pointer event. The scene
    // draws on demand: without the invalidate no frame draws the new pose, and
    // both poses raycast the same matrices (840f29fc).
    holdWheel(angle) {
      const rotation = teapotBody().parent.rotation
      if (angle === null) { delete rotation.y; state().invalidate(); return }
      if (!Object.getOwnPropertyDescriptor(rotation, 'y')) {
        const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(rotation), 'y')
        Object.defineProperty(rotation, 'y', { configurable: true, get() { return own.get.call(this) }, set() {} })
      }
      rotation._y = angle
      rotation._onChangeCallback()
      state().invalidate()
    },
    meterRead() { const m = { ...window.__occMeter }; window.__occMeter = { calls: 0, ms: 0 }; return m },
    renders: () => state().gl.info.render.calls,
    bodyOptOut(on) {
      const body = teapotBody(), proto = meshProto()
      if (on) body.raycast = () => {}
      else delete body.raycast
      return body.raycast === proto.raycast ? 'default' : 'no-op'
    },
    frames(ms) {
      return new Promise(resolve => {
        const times = []
        const t0 = performance.now()
        const step = t => { times.push(t); if (t - t0 < ms) requestAnimationFrame(step); else resolve(times) }
        requestAnimationFrame(step)
      }).then(times => { const d = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b); return { frames: d.length, meanMs: d.reduce((a, b) => a + b, 0) / d.length, p95Ms: d[Math.floor(d.length * 0.95)] } })
    },
    bench(x, y, n) {
      const s = state(), proto = meshProto(), mara = window.__occMara
      const rays = []
      for (let i = 0; i < n; i++) { s.raycaster.setFromCamera(ndcOf(s, x + (i % 7) * 0.3, y + (i % 5) * 0.3), s.camera); rays.push(s.raycaster.ray.clone()) }
      const time = (fn) => { const t = performance.now(); for (const r of rays) { s.raycaster.ray.copy(r); fn() } return (performance.now() - t) / n * 1000 }
      const perMesh = []
      s.scene.traverse(o => {
        if (!o.isMesh || !visibleChain(o) || o.raycast !== proto.raycast) return
        const index = o.geometry.index, triangles = (index ? index.count : o.geometry.attributes.position.count) / 3
        perMesh.push({ type: o.geometry.type, triangles, us: Math.round(time(() => plainRaycast.call(o, s.raycaster, [])) * 10) / 10 })
      })
      const plain = time(() => plainRaycast.call(mara, s.raycaster, []))
      const region = []
      const withRegion = (() => { const t = performance.now(); for (const r of rays) { s.raycaster.ray.copy(r); mara.raycast(s.raycaster, region); region.length = 0; } return (performance.now() - t) / n * 1000 })()
      return { plainUs: Math.round(plain * 10) / 10, hitRegionUs: Math.round(withRegion * 10) / 10, perMesh: perMesh.sort((a, b) => b.us - a.us).slice(0, 8) }
    },
    top: (x, y) => hitsAt(x, y).slice(0, 3).map(h => ({ note: notes().indexOf(h.object), own: h.own, d: Math.round(h.distance), type: h.object.geometry?.type, uv: h.uv ? [h.uv.x.toFixed(2), h.uv.y.toFixed(2)] : null })),
    mark(index) { window.__occMara = notes()[index] },
    centerOf: index => project(notes()[index], 0.5, 0.55),
    project: (u, v) => project(window.__occMara, u, v),
    coverAt(x, y) {
      const hits = hitsAt(x, y), mara = window.__occMara
      const onMara = hits.find(h => h.object === mara)
      if (!onMara) return { onMara: false }
      const nearer = hits.filter(h => h.distance < onMara.distance * (1 - 1e-4) && !h.own)
      return { onMara: true, covered: nearer.length > 0, uv: [onMara.uv.x, onMara.uv.y], by: nearer[0]?.object.name || nearer[0]?.object.geometry?.type || null }
    },
    textareaUv() {
      const area = [...document.querySelectorAll('textarea')].find(t => t.labels?.[0]?.textContent?.includes('Mara'))
      const note = area?.closest('article')
      if (!area || !note) return null
      const a = area.getBoundingClientRect(), n = note.getBoundingClientRect()
      return { u0: (a.left - n.left) / n.width, u1: (a.right - n.left) / n.width, v0: 1 - (a.bottom - n.top) / n.height, v1: 1 - (a.top - n.top) / n.height }
    },
    maraFocused: () => { const a = document.activeElement; return a instanceof HTMLTextAreaElement && Boolean(a.labels?.[0]?.textContent?.includes('Mara')) },
    blur: () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() },
    wheel: () => Number(/Wheel (\d+)/.exec(document.querySelector('.rn-readout')?.textContent ?? '')?.[1]),
    onBody: () => /On the body (\d+)/.exec(document.querySelector('.rn-readout')?.textContent ?? '')?.[1],
    engine: () => window.__munari?.engine(),
  }
}
