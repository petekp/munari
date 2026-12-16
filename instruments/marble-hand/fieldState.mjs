// The marble-hand field readers — the page field's clock, frames and picture,
// its canvas, and the reflection's bake counters, read from the page for the
// gate's colour-motion checks.

export function readColorMotion(page) {
  return page.evaluate(() => {
    // Small readers, not one guarded expression: this runs on a cold page
    // with no hand, no capture copy and no field canvas as well as a live one.
    const values = (source, keys) => {
      const out = {}
      for (const key of keys) out[key] = source ? source[key] : null
      return out
    }
    const marks = (selector) => {
      const root = document.querySelector(selector)
      const background = root ? root.querySelector('.mh-background') : null
      return {
        state: root ? root.getAttribute('data-motion') : null,
        visualization: background ? background.getAttribute('data-visualization') : null,
      }
    }
    const store = window.__r3f
    const environment = store ? store.scene.environment : null
    const native = marks('.mh-app > .mh-sheet')
    const copy = marks('.mh-sheet:not(.mh-app > .mh-sheet)')
    return {
      state: native.state,
      visualization: native.visualization,
      copyState: copy.state,
      copyVisualization: copy.visualization,
      // The reflected copy takes the clock through a subscription, so this
      // is the second it will draw, not a second reading of wall time.
      reflectedTime: store ? store.scene.userData.marbleBackgroundTime : null,
      ...values(window.__marbleBackground, ['theme', 'frames', 'draws', 'time', 'running', 'contextLost']),
      ...values(environment ? environment.userData : null,
        ['backgroundTheme', 'backgroundTime', 'generation', 'captureRevision']),
    }
  })
}

// The field canvas is a second renderer's context inside the page. A cloned
// canvas is blank, which is why the reflection draws the shader itself; if
// this one is missing or lost, the page falls back to a CSS gradient.
export function readFieldCanvas(page) {
  return page.evaluate(() => {
    const background = document.querySelector('.mh-app > .mh-sheet .mh-atmosphere .mh-background')
    const canvas = background ? background.querySelector('canvas.mh-field') : null
    if (!canvas) return { background: Boolean(background), canvas: false }
    // getContext returns the canvas's existing context only for its own
    // type, so exactly one of these is non-null on a live field.
    const gpu = canvas.getContext('webgpu')
    const gl = gpu ? null : canvas.getContext('webgl2')
    // A WebGPU canvas has no lost flag; the field records its device loss.
    const lost = gl ? gl.isContextLost() : gpu ? window.__marbleBackground?.contextLost ?? null : null
    return {
      background: true,
      canvas: true,
      fallback: background.hasAttribute('data-fallback'),
      width: canvas.width,
      cssWidth: Math.round(canvas.getBoundingClientRect().width),
      context: Boolean(gpu || gl),
      lost,
      fieldCanvases: document.querySelectorAll('canvas.mh-field').length,
      // The copy must paint nothing where the field is, or its pixels hide
      // the shader the reflection draws behind it.
      copyPaper: (() => {
        const copy = document.querySelector('.mh-sheet:not(.mh-app > .mh-sheet)')
        if (!copy) return null
        const style = getComputedStyle(copy)
        return { color: style.backgroundColor, image: style.backgroundImage }
      })(),
    }
  })
}

// A held clock still bakes once: the reflection has to reach the second the
// page stopped on. Everything a pause claims is measured after that bake.
export async function settleReflection(page) {
  await page.waitForFunction(() => {
    const environment = window.__r3f?.scene.environment
    const generation = environment?.userData.generation
    if (!Number.isFinite(generation)) return false
    const record = window.__marbleGateSettle || { generation: -1, quiet: 0 }
    record.quiet = generation === record.generation ? record.quiet + 1 : 0
    record.generation = generation
    window.__marbleGateSettle = record
    return record.quiet >= 8
  }, { timeout: 10_000, polling: 'raf' })
  await page.evaluate(() => { window.__marbleGateSettle = undefined })
}

export async function sampleColorMotion(page, durationMs = 400) {
  return page.evaluate((durationMs) => new Promise((resolve) => {
    const values = (source, keys) => {
      const out = {}
      for (const key of keys) out[key] = source ? source[key] : null
      return out
    }
    // sampleHash draws one frame off the loop and reads it back, so it
    // counts as a draw and never as a frame: a held page must look held.
    const sample = () => {
      const field = window.__marbleBackground
      const environment = window.__r3f ? window.__r3f.scene.environment : null
      return {
        hash: field ? field.sampleHash() : null,
        ...values(field, ['theme', 'frames', 'draws', 'time', 'running', 'contextLost']),
        ...values(environment ? environment.userData : null,
          ['backgroundTheme', 'backgroundTime', 'generation', 'captureRevision']),
      }
    }
    // The capture puts each rebuilt copy into its wrapper, so the wrapper's
    // child list changes once per rebuild, however the paints coalesce.
    const wrapper = document.querySelector('.mh-sheet:not(.mh-app > .mh-sheet)')?.parentElement ?? null
    let rebuilds = 0
    const rebuildObserver = new MutationObserver((records) => { rebuilds += records.length })
    if (wrapper) rebuildObserver.observe(wrapper, { childList: true })
    const first = sample()
    const started = performance.now()
    let maxClockError = 0
    let unreflected = 0
    const tick = () => {
      const field = window.__marbleBackground
      const reflected = window.__r3f?.scene.userData.marbleBackgroundTime
      if (field && Number.isFinite(reflected)) {
        maxClockError = Math.max(maxClockError, Math.abs(reflected - field.time) * 1000)
      } else unreflected++
      const elapsed = performance.now() - started
      if (elapsed < durationMs) { requestAnimationFrame(tick); return }
      const last = sample()
      rebuildObserver.disconnect()
      resolve({
        first, last, maxClockError, unreflected, elapsed, copyFound: wrapper !== null, rebuilds,
        fps: Math.round((last.frames - first.frames) / (elapsed / 1000)),
      })
    }
    requestAnimationFrame(tick)
  }), durationMs)
}
