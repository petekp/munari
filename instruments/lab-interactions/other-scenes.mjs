// The scenes of gate:lab-interactions that report as one case, `other
// scenes`: Workspace, Glass, Optics, Explode, Logo and Logo's Tweaks panel
// here, with Genie and the phone header from their own modules. `ctx.page` is the page `ctx.go` last
// opened, and `ctx.settle` waits on it for a condition. Logo visibility
// samples check CSS ownership; they do not read compositor pixels.

// A wait for Logo's renderer switch, not a latency budget. The switch to 3D
// took 0.4–0.7 s on m2 and 3.9 s on the hosted runner's software renderer
// (2026-12-01); a 3 s wait failed there.
const LOGO_HANDOFF_TIMEOUT_MS = 30_000
// Frames sampled after the switch back, where page letters reappear.
const RETURN_FRAMES = 30

async function drag(page, from, to) {
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  await page.mouse.move(to[0], to[1], { steps: 8 })
  await page.mouse.up()
}
const changed = (a, b) => a.some((value, index) => Math.abs(value - b[index]) > 1e-3)

// Workspace: real focus enters a real field, a relayed click changes it,
// and a panel drag cannot strand the camera controls disabled.
export async function workspace(ctx) {
  await ctx.go('workspace')
  const { page, problems, settle } = ctx
  // The reroute happens on the canvas's own focus event, so the interior
  // control has to exist BEFORE focus is handed over — waiting afterwards
  // would never recover, because the event has already been handled.
  if (!(await settle(() =>
    Boolean(document.querySelector('[data-munari-surface="workspace-pr"] input')),
  ))) {
    problems.push('workspace source published no control to route focus into')
  }
  await page.evaluate(() => document.querySelector('canvas[data-engine]')?.focus())
  const routed = await settle(
    () =>
      document.activeElement?.tagName === 'INPUT' &&
      window.__focusScene?.locate?.().level === 'interior',
    2_000,
  )
  if (!routed) {
    const focus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      level: window.__focusScene?.locate?.().level,
    }))
    problems.push(
      `focusing the workspace canvas left focus at ${JSON.stringify(focus)}, not an interior control`,
    )
  }
  const checkbox = await ctx.sourcePoint('workspace-pr', 'workspace-pr', 'input')
  if (!checkbox) problems.push('workspace did not expose a projected checkbox')
  else {
    const before = await page.$eval('[data-munari-surface="workspace-pr"] input', (el) => el.checked)
    await page.mouse.click(checkbox.x, checkbox.y)
    const after = await page.$eval('[data-munari-surface="workspace-pr"] input', (el) => el.checked)
    if (before === after) problems.push('workspace Surface click did not reach its checkbox')
  }
  await page.evaluate(() => { window.__workspace.setMotion('instant'); window.__workspace.approach('pr') })
  await settle(() => !window.__workspaceRig().tweening && window.__workspaceRig().enabled)
  const panel = await page.evaluate(() => {
    const group = window.__r3f.scene.getObjectByName('workspace-pr')?.parent
    const handle = group?.children.find(child => child.geometry?.type === 'BoxGeometry')
    if (!handle) return null
    const point = handle.getWorldPosition(handle.position.clone()).project(window.__r3f.camera)
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    return { position: group.position.toArray(), x: canvas.left + (point.x + 1) * canvas.width / 2, y: canvas.top + (1 - point.y) * canvas.height / 2 }
  })
  if (!panel) problems.push('workspace did not expose its panel drag handle')
  else {
    await page.mouse.move(panel.x, panel.y)
    await page.mouse.down()
    if (await page.evaluate(() => window.__workspaceRig?.().enabled) !== false) problems.push('workspace panel press did not acquire the drag')
    await page.mouse.move(panel.x - 110, panel.y + 70, { steps: 8 })
    await page.mouse.up()
    const after = await page.evaluate(() => window.__r3f.scene.getObjectByName('workspace-pr').parent.position.toArray())
    if (!changed(panel.position, after)) problems.push('workspace panel handle did not move its panel')
  }
  const recovered = await page.evaluate(() => window.__workspaceRig?.().enabled)
  if (recovered !== true) problems.push('workspace panel drag left OrbitControls disabled')
  const workspaceCamera = await page.evaluate(() => window.__r3f.camera.position.toArray())
  await drag(page, [60, 760], [170, 700])
  const workspaceMoved = await page.evaluate(() => window.__r3f.camera.position.toArray())
  if (!changed(workspaceCamera, workspaceMoved)) problems.push('workspace camera did not move on canvas drag')
}

// Glass: pointer movement drives parallax and an actual press reaches the
// nested DOM button through the transparent material.
export async function glass(ctx) {
  await ctx.go('glass')
  const { page, problems, settle } = ctx
  await page.mouse.move(100, 100)
  // Opposite pointer positions must move the camera to opposite sides.
  // Damping toward one stale target cannot satisfy the return trip.
  if (!await settle(() => window.__r3f.camera.position.x < -1e-3, 3_000)) problems.push('glass camera did not follow the pointer left')
  await page.mouse.move(1100, 700)
  if (!await settle(() => window.__r3f.camera.position.x > 1e-3, 3_000)) problems.push('glass camera did not follow the pointer right')
  await page.mouse.move(100, 100)
  if (!await settle(() => window.__r3f.camera.position.x < -1e-3, 3_000)) problems.push('glass camera did not follow the pointer back left')
  const cta = await ctx.sourcePoint('glass-pill', 'glass-pill', 'button')
  if (!cta) problems.push('glass did not expose the CTA hit point')
  else {
    const before = await page.evaluate(() => window.__glass.glows().length)
    await page.mouse.move(cta.x, cta.y)
    await page.mouse.down()
    const struck = await settle((count) => window.__glass.glows().length > count, 2_000, before)
    await page.mouse.up()
    if (!struck) problems.push('glass CTA press did not reach its DOM button')
  }
}

// Optics is a full-scene canvas, not an overlay route: a click on its rail
// proves SurfaceCanvas keeps normal R3F input outside `surfaces` pointer mode.
export async function optics(ctx) {
  await ctx.go('optics')
  const { page, problems } = ctx
  const loupe = await page.evaluate(() => {
    const object = window.__r3f.scene.getObjectByName('optics-rail-loupe')
    if (!object) return null
    const point = object.getWorldPosition(object.position.clone()).project(window.__r3f.camera)
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    return {
      x: canvas.left + ((point.x + 1) / 2) * canvas.width,
      y: canvas.top + ((1 - point.y) / 2) * canvas.height,
    }
  })
  if (!loupe) problems.push('optics did not expose the loupe rail')
  else {
    const before = await page.$eval('.opt-readout h2', element => element.textContent)
    if (before !== 'nothing in hand') problems.push('optics did not begin with an empty hand')
    await page.mouse.click(loupe.x, loupe.y)
    await page.waitForFunction(() => document.querySelector('.opt-readout h2')?.textContent === "printer's loupe")
  }
}

export async function explode(ctx) {
  await ctx.go('explode')
  const { page, problems } = ctx
  const before = await page.evaluate(() => window.__r3f.camera.position.toArray())
  await drag(page, [1080, 180], [970, 250])
  const after = await page.evaluate(() => window.__r3f.camera.position.toArray())
  if (!changed(before, after)) problems.push('explode camera did not move on mouse drag')
}

// Logo: each sampled CSS state must offer a visible presentation. The
// observer samples every frame from before the switch to 3D until the page
// has shown its letters for RETURN_FRAMES frames after the switch back, so
// its evidence covers both handoffs however long the renderer takes.
export async function logo(ctx) {
  await ctx.go('logo')
  const { page, problems, settle } = ctx
  await page.evaluate(() => {
    const watch = { gaps: 0, total: 0, missingLetters: 0, phases: new Set(), returnedFrames: 0, running: true }
    window.__logoWatch = watch
    const frame = () => {
      if (!watch.running) return
      const letters = [...document.querySelectorAll('.logo-letter')]
      const canvas = document.querySelector('.logo-canvas')
      const phase = document.querySelector('.logo-word')?.dataset.phase
      watch.phases.add(phase)
      if (watch.phases.has('gl') && phase === 'page') watch.returnedFrames++
      if (letters.length) {
        watch.total++
        const pageHidden = letters.every(letter => getComputedStyle(letter).visibility === 'hidden')
        if (pageHidden && (!canvas || getComputedStyle(canvas).display === 'none' || getComputedStyle(canvas).visibility === 'hidden' || Number(getComputedStyle(canvas).opacity) < 0.01)) watch.gaps++
      } else watch.missingLetters++
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await page.click('button[data-renderer="gl"]')
  if (!(await settle(() => document.querySelector('.logo-word')?.getAttribute('data-phase') === 'gl', LOGO_HANDOFF_TIMEOUT_MS))) {
    problems.push(`logo did not hand off to the 3D renderer within ${LOGO_HANDOFF_TIMEOUT_MS} ms`)
  } else {
    await page.click('button[data-renderer="html"]')
    if (!(await settle((frames) => window.__logoWatch.returnedFrames >= frames, LOGO_HANDOFF_TIMEOUT_MS, RETURN_FRAMES))) {
      problems.push(`logo did not show its page letters for ${RETURN_FRAMES} frames within ${LOGO_HANDOFF_TIMEOUT_MS} ms of the switch back`)
    }
  }
  const seen = await page.evaluate(() => {
    const watch = window.__logoWatch
    watch.running = false
    return { gaps: watch.gaps, total: watch.total, missingLetters: watch.missingLetters, phases: [...watch.phases] }
  })
  if (!seen.total || seen.missingLetters || !seen.phases.includes('gl') || !seen.phases.includes('page')) problems.push(`logo visibility observer missed its required states: ${JSON.stringify(seen)}`)
  if (seen.gaps !== 0) problems.push(`logo had ${seen.gaps}/${seen.total} invisible handoff frames`)
}

// The tuning panel (components/TuningPanel.tsx) swaps its Tweaks button for
// the panel and back, so the pressed button unmounts. A keyboard user must
// land on the button that replaced it, not on the page body. `?bare` hides
// the panel, so this opens Logo framed, as the site shell shows it.
export async function tweaks(ctx) {
  await ctx.go('logo', { framed: true })
  await pressTweaksKey(ctx, 'Tweaks', 'Hide')
  await pressTweaksKey(ctx, 'Hide', 'Tweaks')
}

async function pressTweaksKey({ page, problems, settle }, pressed, expected) {
  const found = await page.evaluate((label) => {
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === label)
    button?.focus()
    return document.activeElement === button
  }, pressed)
  if (!found) {
    problems.push(`logo: could not focus the tuning panel's ${pressed} button`)
    return
  }
  await page.keyboard.press('Enter')
  if (!(await settle((label) => document.activeElement?.textContent === label, 2_000, expected))) {
    const focused = await page.evaluate(() => document.activeElement?.tagName.toLowerCase())
    problems.push(`logo: pressing Enter on the tuning panel's ${pressed} button left focus on ${focused}, not ${expected}`)
  }
}
