// The touch-target part of gate:lab-interactions: on a touch screen, each
// control in the site bar, the home header and the Why and Style contents
// takes taps across at least 44 x 44 px, no control takes the taps that land
// on another control's own box, and each site page header's controls stay
// inside the narrowest phone.
//
// The bar's nav links, its wordmark and the agent prompt button took taps
// across 22 to 31 px on a touch screen, under the 44 px the style guide
// promises (m2, 2026-12-15). They keep their size and grow their hit area
// from a pseudo-element (system.css, `.m-touch-target`), which no layout
// check can see, so this part reads the element under each point. Why's and
// Style's contents links sat on rows 28 px apart, which held their hit areas
// to 29 to 40 px (m2, 2026-12-15); on a touch screen the rows are now 44 px
// apart. No shipped list now stacks links closer than 44 px, so one view
// pulls Why's contents rows back to 8 px apart to check that a hit area stays
// beneath its neighbours' boxes.
//
// At 320 px the Style page's Guide and GitHub links, and the Agent prompt
// button on Home, Why and Architecture, sat partly past the viewport edge,
// where a tap cannot reach them (m2, 2026-12-16). Style's nav now wraps, and
// the other three headers shrink their wordmark on phones under 360 px.

const MIN_TARGET_PX = 44
// Hit extents are walked outward from a control's centre in steps this size.
const STEP_PX = 0.5
// Where a control's own box is sampled, as fractions of its width and height.
// The outer rows sit 5% in, because a neighbour's hit area takes an edge first:
// a link 8 px below another reached 4 px into it (m2, 2026-12-15).
const OWN_BOX_FRACTIONS = [0.05, 0.25, 0.5, 0.75, 0.95]
const OWN_BOX_POINTS = OWN_BOX_FRACTIONS.length ** 2
// siteOpening.ts keeps the shell inert under its cover until the frame says this.
const READY_FRAME = "<!doctype html><script>parent.postMessage('munari-lab:page-ready', location.origin)</script>"
const TABLET = { width: 1024, height: 768, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
// The narrowest phone the lab supports.
const SMALL_PHONE = { width: 320, height: 568, deviceScaleFactor: 2, isMobile: true, hasTouch: true }

function measureTargets({ selector, minPx, stepPx, fractions }) {
  const control = (element) => element?.closest('a, button')
  return [...document.querySelectorAll(selector)].map((target) => {
    const box = target.getBoundingClientRect()
    const name = (target.getAttribute('aria-label') || target.textContent).trim()
    let ownBoxLost = 0
    for (const across of fractions) {
      for (const down of fractions) {
        if (control(document.elementFromPoint(box.left + box.width * across, box.top + box.height * down)) !== target) ownBoxLost++
      }
    }
    const reach = (dx, dy) => {
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2
      for (let distance = 0; distance < minPx; distance += stepPx) {
        const x = cx + dx * distance, y = cy + dy * distance
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return minPx
        if (control(document.elementFromPoint(x, y)) !== target) return distance
      }
      return minPx
    }
    return {
      name,
      shown: box.width > 0 && box.height > 0,
      inside: box.left >= 0 && box.right <= innerWidth,
      width: reach(-1, 0) + reach(1, 0),
      height: reach(0, -1) + reach(0, 1),
      ownBoxLost,
    }
  })
}

export async function walkTouchTargets({ browser, server, port }) {
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const views = [
    { label: 'site bar on a tablet', scene: DEMOS[0].id, viewport: TABLET, selector: '.site-bar-logo, .m-bar-links a, .agent-prompt-trigger', expected: 4, sized: true },
    { label: 'home header on a phone', scene: 'home', viewport: PHONE, selector: '.home-header :is(a, button)', expected: 5, sized: true },
    { label: "Home's header on a small phone", scene: 'home', viewport: SMALL_PHONE, selector: '.home-header :is(a, button)', expected: 5, sized: false },
    { label: "Why's contents on a phone", scene: 'why', viewport: PHONE, selector: '.why-contents a', expected: 6, sized: true },
    { label: "Why's contents stacked 8 px apart", scene: 'why', viewport: PHONE, selector: '.why-contents a', expected: 6, sized: false, css: '.why-contents { row-gap: var(--m-s2) !important }' },
    { label: "Why's header on a small phone", scene: 'why', viewport: SMALL_PHONE, selector: '.why-header :is(a, button)', expected: 5, sized: false },
    { label: "Style's contents on a phone", scene: 'style', viewport: PHONE, selector: '.style-contents a', expected: 6, sized: true },
    { label: "Style's header on a small phone", scene: 'style', viewport: SMALL_PHONE, selector: '.style-header :is(a, button)', expected: 5, sized: false },
    { label: "Architecture's header on a small phone", scene: 'architecture', viewport: SMALL_PHONE, selector: '.arch-header :is(a, button)', expected: 5, sized: false },
  ]
  const problems = []
  const page = await browser.newPage()
  try {
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const demoFrame = request.isNavigationRequest() && request.frame() !== page.mainFrame()
      if (demoFrame) request.respond({ status: 200, contentType: 'text/html', body: READY_FRAME })
      else request.continue()
    })
    // Views of one scene share a page load and resize between them; a page
    // load costs 2 to 3 s on CI's software renderer, and the gate has a
    // 300 s deadline.
    let loaded = null
    for (const { label, scene, viewport, selector, expected, sized, css } of views) {
      await page.setViewport(viewport)
      if (scene !== loaded) {
        await page.goto(`http://localhost:${port}/?scene=${scene}`, { waitUntil: 'load' })
        await page.waitForSelector('html:not([data-opening])', { timeout: 30_000 })
        await page.evaluate(() => document.fonts.ready)
        loaded = scene
      } else {
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      }
      if (css) await page.addStyleTag({ content: css })
      // Points past the viewport have no element, so the group is measured on screen.
      await page.evaluate((s) => document.querySelector(s)?.parentElement?.scrollIntoView({ block: 'center' }), selector)
      if (!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))) {
        problems.push(`touch targets, ${label}: the page does not match (pointer: coarse), so nothing was measured`)
        continue
      }
      const targets = (await page.evaluate(measureTargets, { selector, minPx: MIN_TARGET_PX, stepPx: STEP_PX, fractions: OWN_BOX_FRACTIONS })).filter((target) => target.shown)
      if (targets.length < expected) problems.push(`touch targets, ${label}: found ${targets.length} controls, expected at least ${expected}`)
      for (const { name, width, height, ownBoxLost, inside } of targets) {
        if (!inside) problems.push(`touch targets, ${label}: "${name}" reaches past the viewport edge`)
        if (ownBoxLost) problems.push(`touch targets, ${label}: another control takes ${ownBoxLost} of ${OWN_BOX_POINTS} points on "${name}"`)
        if (sized && (width < MIN_TARGET_PX || height < MIN_TARGET_PX)) problems.push(`touch targets, ${label}: "${name}" takes taps across only ${width} x ${height} px, under ${MIN_TARGET_PX}`)
      }
    }
  } finally {
    await page.close()
  }
  return problems
}
