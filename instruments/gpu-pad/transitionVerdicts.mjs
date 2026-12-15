// Slide verdicts — what probe:gpu-pad-transitions judges a recorded slide by.
//
// A slide case moves a card's shadow and a bar beside it together, and the
// slide scorer reads both in each frame. A frame whose shadow falls short of
// the bar is a pad that clipped the shadow. A native live card should also
// move the bar on every page frame, so a repeated bar is a pad move that held
// the paint. A reversed slide starts and ends at SLIDE_FROM, so on both engines
// it must also show the shadow and the bar out past it: a slide that never
// left SLIDE_FROM passed on snapDOM until 2026-12-15. transitions.mjs owns the
// cases; this module owns the verdicts.

const SLIDE_FROM = 8
const SLIDE_TO = 120
const SLIDE_PX = 1

export function slideFailures(id, spec, engine, { prior, rows }) {
  const failures = []
  const short = rows.filter((row) => row.bar - row.shadow > SLIDE_PX)
  const apart = (row, reach) => Math.abs(row.shadow - reach) > SLIDE_PX || Math.abs(row.bar - reach) > SLIDE_PX
  if (apart(prior, SLIDE_FROM)) failures.push(`${id}: before the change the shadow reaches ${prior.shadow} px and the bar is ${prior.bar} px, not ${SLIDE_FROM}`)
  const end = spec.reverseAt ? SLIDE_FROM : SLIDE_TO
  if (apart(rows.at(-1), end)) failures.push(`${id}: after the change the shadow reaches ${rows.at(-1).shadow} px and the bar is ${rows.at(-1).bar} px, not ${end}`)
  if (spec.reverseAt && !rows.some((row) => row.bar - SLIDE_FROM > SLIDE_PX && row.shadow - SLIDE_FROM > SLIDE_PX)) {
    failures.push(`${id}: no frame shows the shadow and the bar out past ${SLIDE_FROM} px, so the reversed slide drew no motion`)
  }
  if (short.length) failures.push(`${id}: in ${short.length} of ${rows.length} frames the shadow falls short of the bar, from ${short[0].at} to ${short.at(-1).at} ms`)
  if (spec.everyFrame && engine === 'native') {
    // An overshooting easing carries the bar past SLIDE_TO, so a frame of
    // the slide is one apart from both ends, not one between them: the
    // hosted runner drew four of its five slide frames past 120 px.
    const sliding = rows.filter((row) => Math.abs(row.bar - SLIDE_FROM) > SLIDE_PX && Math.abs(row.bar - SLIDE_TO) > SLIDE_PX)
    // The bar may show the value where the slide turns twice: a reversed
    // transition starts at the value it turns at, and the root binding's
    // card showed 57.8 px twice there (m2, 2026-12-13). An overshoot turns
    // at its peak.
    const turn = sliding.reduce((most, row, i) => (row.bar > sliding[most].bar ? i : most), 0)
    const stalled = sliding.filter((row, i) => i > 0 && i !== turn + 1 && row.bar === sliding[i - 1].bar)
    if (sliding.length < 2) failures.push(`${id}: ${sliding.length} frames showed the bar apart from ${SLIDE_FROM} and ${SLIDE_TO} px, so the slide drew no motion`)
    if (stalled.length) failures.push(`${id}: in ${stalled.length} of ${sliding.length} frames of the slide the bar did not move, from ${stalled[0].at} to ${stalled.at(-1).at} ms`)
  }
  return failures
}
