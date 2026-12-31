// Held funnel — the scheda sheet held open part way into the dock by a hand,
// and the shade its right edge carries row by row in one recorded image.
//
// The law: the fade is on compression, not on the clock. Held open by a
// hand, so the funnel stands still and one image holds the whole
// gradient at once. For each row of the sheet we find both edges (scanning
// in from clear bench on each side) and measure the ink just inside them;
// the right edge carries the shade and the left carries only the border, so
// the difference is the shade with its confounds already subtracted.
//
// One frame, two answers — the crest still wearing its shadow while
// the flank below has lost it — which no fade driven by t can produce,
// because at any single instant such a fade has applied the same
// factor everywhere.
//
// The image is the last of a short recording on the platform recorder
// (handoff-fidelity/recorders.mjs), the capture path the handoff legs judge.
// It is one still image, so no page-frame coverage applies. Its rows start at
// the sheet's titlebar, below the page clock strip (CLOCK_CLEAR_Y).
//
// This module owns the drag, the profile and this leg's verdict;
// shadow-travels.mjs owns the cleared desk it starts from.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { requireClearOfClock } from '../recordPageFrames.mjs'
import { scoreScreencast } from '../screencastRecording.ts'
import { tilesReached } from './reverseHandoff.mjs'

// Page frames recorded after the funnel has settled. The profile reads the
// last image, so the extra frames put it past any image composited before the
// recording began (screencastRecording.ts drops those it can identify).
const STILL_FRAMES = 4
// The sheet moves toward the hand a step each frame (drivePresentationStep) and
// then repeats the same progress. Three equal frames show it has stopped.
const SETTLED_FRAMES = 3

/** Waits until the page copy is gone and the held sheet has reached the hand and stopped. The run's hard deadline is its only limit. */
const funnelSettled = (page) =>
  page.waitForFunction((frames) => {
    const away = document.querySelector('.gen-slot[data-win="scheda"]').dataset.away === 'true'
    const progress = document.querySelector('.gen-tile[data-win="scheda"]').style.getPropertyValue('--gen-progress')
    const last = window.__heldFunnel
    const repeats = away && Number(progress) > 0 && last?.progress === progress ? last.repeats + 1 : 0
    window.__heldFunnel = { progress, repeats }
    return repeats >= frames
  }, { timeout: 0 }, SETTLED_FRAMES)

// Runs in the page: serialized, so it reads no module scope. Reads the one
// image it is given and summarizes it as the funnel's rows.
function createFunnelProfileScorer(_reference, { y0, yEnd, drop }) {
  let profile = null
  return {
    inspect(image) {
      const { data: d, width, height } = image.ctx.getImageData(0, 0, image.width, image.height)
      const lum = (x, y) => {
        const i = (y * width + x) * 4
        return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
      }
      // Left of this is the lab's own scene menu — a column of bright
      // panels in dark rules that answers every test the sheet answers,
      // and which this leg spent a run measuring instead. The sheet
      // never goes near it: it starts right of centre and drains toward
      // a dock that is right of centre too.
      const X_MIN = 200

      // The tile's period, asked of the desk rather than written down
      // here — the pattern is the scene's to change, and an instrument
      // holding its own copy of a scene constant is a second source of
      // truth that goes stale silently. A desk with no pattern answers
      // nothing and P falls to 1, which is one residue class: the scalar
      // ground this leg used before there was a surface, exactly.
      const P =
        parseFloat(getComputedStyle(document.querySelector('.gen-page')).getPropertyValue('--tile'))
        || 1

      // The ground is read, not named — the same discipline mouth-anchor
      // learned when the dock's tray went away and a hard-coded luma
      // matched nothing. Read as the MEDIAN of the scan region rather
      // than off a patch, because every patch is a bet on where the
      // furniture is: the first spelling sampled x 2..22 and, at these
      // y's, that is the scene menu's own border. The bench is the
      // majority of this region by a wide margin at every point in the
      // drain — the funnel is at most half of it at the top row and a
      // sliver by the mouth — so the middle value IS the desk, with
      // nothing to place by hand.
      //
      // And it is a SURFACE, not a number. The desk carries a tiled
      // pattern, so "the bench" is P×P different lumas depending on
      // where in the tile a pixel falls — a 23-luma bevel against an
      // edge test that fires at 6, which means a scalar ground finds the
      // desk's own rules and calls them the sheet. It did: every row
      // came back the full width of the scan region.
      //
      // So the median is taken per RESIDUE CLASS. Each pixel is compared
      // against what the bench does at its own phase in the tile, which
      // is a strictly better question than the old one and reduces to it
      // exactly — on a flat desk all P² classes hold the same value and
      // every number this leg pins is unmoved. The classes are read off
      // the frame rather than computed from the tokens for the reason
      // the scalar was: what the compositor actually put on screen is
      // the only ground that can be wrong in the same direction as the
      // pixels being measured.
      //
      // The median survives the sheet lying across the region because it
      // survives anything that is a minority of its own class, and the
      // funnel covers the classes evenly — it is a shape on the desk,
      // not a comb aligned to the tile.
      const cls = Array.from({ length: P * P }, () => [])
      for (let y = y0; y < Math.min(yEnd, height - 2); y += 2)
        for (let x = X_MIN; x < width - 2; x++) cls[(y % P) * P + (x % P)].push(lum(x, y))
      const tile = cls.map((a) => {
        a.sort((p, q) => p - q)
        return a[a.length >> 1]
      })
      const groundAt = (x, y) => tile[(((y % P) + P) % P) * P + (((x % P) + P) % P)]

      // Ink, not width. A dark RUN at the neck is mostly the resampled
      // edge itself — bilinear filtering ramps from bench to window
      // stock over two or three pixels whatever is or is not painted
      // there — so counting pixels under a threshold measures
      // antialiasing and calls it a shadow. Summing how far each pixel
      // falls below the bench measures the ink that is actually present.
      //
      // And it is taken on BOTH edges, because the shade is on the right
      // and the bottom only. The left edge carries the window's border
      // and the same resampling and nothing else, so right minus left is
      // the shade with every confound already subtracted — no threshold
      // has to be right for that difference to mean what it says.
      // Over a FIXED span inward from the edge, with no early exit. The
      // first spelling walked until it met a pixel brighter than the
      // bench, on the reasoning that brighter means "inside the sheet,
      // past the shade" — and the outermost pixel of a minified edge is
      // a blend of bench and window stock, which is brighter than the
      // bench. So the walk stopped before it had counted anything and
      // reported zero ink at every necked row, in both the working case
      // and the broken one. The span is the drop plus a little: wide
      // enough to hold the shade and the border behind it at full size,
      // and at every smaller size, since the whole L only shrinks.
      //
      // Each pixel is weighed against its OWN class, and that is not
      // merely tolerance of the pattern — it very nearly cancels it. The
      // shade is translucent, so it scales whatever is beneath it: over
      // a cut it lands ~28 below the cut, over the field ~29 below the
      // field, over a lit lip ~31 below the lip. Subtracting the local
      // ground turns a ±12 swing in the background into a ±2 swing in
      // the answer, which is why the ink table pinned in Genie.tsx still
      // reads the same on a desk that now has a surface.
      const span = drop + 3
      const inkFrom = (x, y, step) => {
        let ink = 0
        for (let n = 0; n < span; n++, x += step) {
          if (x < 2 || x > width - 2) break
          ink += Math.max(0, groundAt(x, y) - lum(x, y))
        }
        return ink
      }

      const rows = []
      // Every row, not every third. The flank is the steep part of an
      // S — on a deeper pose the funnel can cross the whole band between
      // two sampled rows, and a leg that measures nothing reports
      // nothing. One image either way; the loop is the cheap part.
      for (let y = y0 + 6; y < Math.min(yEnd, height - 2); y += 1) {
        // Both edges are found by walking IN from clear bench — the
        // right one leftward, the left one rightward. The first spelling
        // found the left edge by starting at the right edge and walking
        // through the sheet until the luma came back to bench, which
        // ends at the first interior pixel that happens to sit near it:
        // on the row through the text field it reported an 81px row of a
        // funnel that is 455px wide there, and the ink either side of
        // that phantom edge was the field's own border. Outside the
        // sheet there is nothing but desk, so approaching from outside
        // cannot be fooled by what the window contains.
        let r = width - 2
        while (r > X_MIN && Math.abs(lum(r, y) - groundAt(r, y)) < 6) r--
        if (r <= X_MIN) continue
        let l = X_MIN
        while (l < r && Math.abs(lum(l, y) - groundAt(l, y)) < 6) l++
        const w = r - l
        if (w < 2 * span) continue // too narrow to read two edges without overlap
        // Is this the SHEET, or something else that is not bench? The
        // page carries headings and labels, and the dock's filled bays
        // are darker than the bench too — the first version of this leg
        // measured all of them, reported a widest row of 241px on a
        // 465px window, and read identical ink off both edges because
        // it was scanning glyphs. The sheet is window stock, which is
        // the one thing on this desk BRIGHTER than the bench, so an
        // interior that is not bright is not the sheet.
        let bright = 0
        for (let n = 1; n <= 5; n++) {
          const x = Math.round(l + (w * n) / 6)
          if (lum(x, y) > groundAt(x, y) + 8) bright++
        }
        if (bright < 4) continue
        rows.push({ y, w, right: inkFrom(r, y, -1), left: inkFrom(l, y, +1) })
      }
      const widest = rows.reduce((a, b) => (b.w > a.w ? b : a), { w: 0 })
      profile = { rows, widest, drop }
      return null
    },
    summarize() {
      if (profile === null) throw new Error('The held funnel image was not read')
      return profile
    },
  }
}

/** Drags the scheda sheet part way into the dock, reads the held funnel, and returns this leg's problems. */
export async function heldFunnelProblems(opened, drop, dumpDir) {
  const { page } = opened
  await tilesReached(page, ['scheda'], false)
  const bar = await page.evaluate(() => {
    const b = document
      .querySelector('.gen-sheet[data-win="scheda"] .gen-titlebar')
      .getBoundingClientRect()
    const dock = document.querySelector('.gen-tile[data-win="scheda"]').getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, dock: dock.top }
  })
  requireClearOfClock({ y: Math.round(bar.top) }, 'the held funnel')
  // Far enough down that the funnel has a real neck to read, and no
  // further. A shallow pull leaves the whole sheet within a few percent
  // of full width, so "broad" and "necked" name the same rows; a deep
  // one drains it almost into the mouth, leaving a hundred pixels of
  // sheet and no gradient at all. Just under half is where the funnel
  // spans the most screen.
  const pull = (bar.dock - bar.y) * 0.42
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  for (let i = 1; i <= 20; i++) await page.mouse.move(bar.x, bar.y + (pull * i) / 20)
  await funnelSettled(page)

  const still = await opened.record(async () => {}, STILL_FRAMES, async (capture) => {
    const last = capture.frames.at(-1)
    if (last === undefined) throw new Error('No image of the held funnel was recorded')
    const scored = await scoreScreencast(page, capture, {
      selectedIndices: [last.index],
      context: {
        y0: Math.round(bar.top),
        // Stop above the dock. The bays are the one other thing on a cleared
        // desk that a row can run into, and a filled one is dark by design.
        yEnd: Math.round(bar.dock) - 6,
        drop,
      },
      createScorer: createFunnelProfileScorer,
    })
    return { data: last.data, profile: scored.summary }
  })
  await page.mouse.up()
  if (dumpDir) {
    mkdirSync(dumpDir, { recursive: true })
    writeFileSync(path.join(dumpDir, 'held-funnel.png'), Buffer.from(still.data, 'base64'))
  }
  const { profile } = still
  const problems = []

  // Rows are classified by how wide they are relative to the widest row
  // on screen, which is the sheet's own top — so this needs no knowledge
  // of where the hand left the funnel.
  //
  // WHERE the two bands sit is the whole leg, and the first choice was
  // wrong. "Broad" against "the neck" reads the same profile whether the
  // fade runs or not, because by the neck the GPU has already averaged
  // the band away against the margin beside it — both cases measure
  // zero and the contract passes on the defect it exists to catch. The
  // bands below are placed off the measured dissolution instead: the
  // crest is where the shade is whole and must stay whole, and the flank
  // is the one stretch that still carries real ink for a fade to remove.
  const scale = (r) => r.w / profile.widest.w
  const crest = profile.rows.filter((r) => scale(r) > 0.92)
  const flank = profile.rows.filter((r) => scale(r) >= 0.55 && scale(r) <= 0.75)
  // Per unit of the row's own scale. An unfaded shade minifies WITH the
  // sheet, so its ink falls in exact proportion to the row's width —
  // which means the raw number drops at the neck whether the fade is
  // working or not, and only the normalised one can tell the two apart.
  // Divided through, an unfaded shade reads the same at the neck as at
  // the top, and a faded one reads zero.
  //
  // Sum over sum, not the mean of the per-row ratios: dividing a row by
  // its own scale multiplies it by eleven down at the mouth, so a mean
  // of ratios lets one stray pixel on the narrowest row outvote every
  // other row in the band. Pooling the ink and pooling the scale gives
  // the same quantity with each row weighted by how much of it there is
  // to measure.
  const shade = (rs) =>
    rs.length
      ? rs.reduce((a, r) => a + (r.right - r.left), 0) /
        rs.reduce((a, r) => a + r.w / profile.widest.w, 0)
      : null
  const crestShade = shade(crest)
  const flankShade = shade(flank)
  if (!Number.isFinite(crestShade) || !Number.isFinite(flankShade))
    problems.push('The held funnel did not produce finite shade measurements in both bands')

  console.log('\n  the funnel held open by a hand, one frame')
  console.log(`    rows read                    ${profile.rows.length} (widest ${profile.widest.w}px)`)
  // A few rows down the funnel, so a failure above can be read rather
  // than re-derived: the profile IS the evidence, and a mean hides where
  // in the sheet it went wrong.
  const every = process.env.ROWS ? 1 : Math.max(1, Math.floor(profile.rows.length / 8))
  console.log('      y     width   right ink   left ink   shade')
  for (let i = 0; i < profile.rows.length; i += every) {
    const r = profile.rows[i]
    console.log(
      `      ${String(r.y).padStart(4)}  ${String(r.w).padStart(5)}px  ${r.right.toFixed(0).padStart(9)}  ${r.left.toFixed(0).padStart(9)}  ${(r.right - r.left).toFixed(0).padStart(6)}`,
    )
  }
  console.log(
    `    crest rows (>92% of widest)  ${crest.length}, shade ink ${crestShade === null ? '—' : crestShade.toFixed(0)}`,
  )
  console.log(
    `    flank rows (55–75%)          ${flank.length}, shade ink ${flankShade === null ? '—' : flankShade.toFixed(0)}`,
  )

  if (!crest.length || !flank.length)
    problems.push(
      `the held funnel gave ${crest.length} crest and ${flank.length} flank rows — the drag did not produce a gradient to measure`,
    )
  else {
    if (crestShade < 60)
      problems.push(
        `the crest of the funnel carries ${crestShade.toFixed(0)} of shade ink against a ${profile.drop}px drop — ` +
          `the shade is fading where the sheet is still full width, which is what a fade driven by t does: at any ` +
          `one instant such a fade has applied the same factor to every row, so it cannot take the flank without the crest`,
      )
    else if (flankShade > crestShade * 0.2)
      problems.push(
        `the flank carries ${flankShade.toFixed(0)} of shade ink to the crest's ${crestShade.toFixed(0)} — ` +
          `scaled for the squeeze that is still the same shadow, so it is being minified rather than faded, and a ` +
          `${profile.drop}px drop at that compression is not a shadow but a haze down one edge of the funnel`,
      )
  }

  return problems
}
