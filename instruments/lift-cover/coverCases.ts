// Lift-cover cases — which way one Surface's color draw hid the page copy of a Surface stacked above it.
//
// The canvas sits above the page, so wherever a Surface draws color, the page copy of
// any page-held Surface under that draw is hidden. That is right when the drawing
// Surface is stacked above the held one. When the held Surface is stacked above, it
// vanishes until it draws on the canvas itself. On gpu-studio's materials tab, Backdrop
// Signal landed 1 frame before Glass Refract and hid it (page-first entry, native
// capture, DPR 2, 1 cold switch in 4, 2026-12-09).
//
// A held Surface is one of three kinds when it is hidden:
//   landed-first        it is lifting, and the Surface over it began drawing color after its lift began
//   landed-before-lift  it is lifting, and the Surface over it was drawing color before its lift began
//   held-on-page        it is in phase 'page' and is not crossing at all
//
// pageRecorder.mjs collects one instance per submission, held Surface and covering
// Surface. This module owns the classification and the episode counts.

export interface CoverInstance {
  readonly frame: number
  readonly t: number
  readonly hidden: string
  readonly hiddenLabel: string
  readonly phase: string
  readonly liftFrame: number | null
  readonly cover: string
  readonly coverLabel: string
  readonly coverColorFrame: number | null
  readonly coverWaitMs: number
  readonly above: boolean | null
  readonly area: number
  readonly boxArea: number
}

export const COVER_CASES = ['landed-first', 'landed-before-lift', 'held-on-page'] as const
export type CoverCase = (typeof COVER_CASES)[number]

export function coverCase(instance: CoverInstance): CoverCase | null {
  if (instance.above !== true) return null
  if (instance.phase === 'page') return 'held-on-page'
  if (instance.liftFrame === null || instance.coverColorFrame === null) return 'landed-first'
  return instance.coverColorFrame >= instance.liftFrame ? 'landed-first' : 'landed-before-lift'
}

export interface CoverEpisode {
  readonly caseId: CoverCase
  readonly hiddenLabel: string
  readonly coverLabel: string
  readonly firstFrame: number
  readonly frames: number
  readonly shownMs: number
  readonly maxShare: number
}

// A hidden copy stays hidden until the next submission redraws the canvas, so an
// episode lasts from its first submission to the submission after its last.
// frameTimes[n] is submission n's time; endT closes an episode the recording ended in.
export function coverEpisodes(instances: readonly CoverInstance[], frameTimes: readonly number[] = [], endT?: number): CoverEpisode[] {
  const byPair = new Map<string, { caseId: CoverCase; instances: CoverInstance[] }>()
  for (const instance of instances) {
    const caseId = coverCase(instance)
    if (!caseId) continue
    const key = `${caseId}|${instance.hidden}|${instance.cover}`
    const group = byPair.get(key) ?? { caseId, instances: [] }
    group.instances.push(instance)
    byPair.set(key, group)
  }
  const episodes: CoverEpisode[] = []
  for (const { caseId, instances: group } of byPair.values()) {
    const perFrame = new Map<number, CoverInstance>()
    for (const instance of group) {
      const seen = perFrame.get(instance.frame)
      if (!seen || instance.area > seen.area) perFrame.set(instance.frame, instance)
    }
    const frames = [...perFrame.values()].sort((a, b) => a.frame - b.frame)
    let run: CoverInstance[] = []
    const close = () => {
      const first = run[0]
      const last = run.at(-1)
      if (!first || !last) return
      episodes.push({
        caseId,
        hiddenLabel: first.hiddenLabel,
        coverLabel: first.coverLabel,
        firstFrame: first.frame,
        frames: run.length,
        shownMs: (frameTimes[last.frame + 1] ?? endT ?? last.t) - first.t,
        maxShare: Math.max(...run.map((i) => (i.boxArea > 0 ? i.area / i.boxArea : 0))),
      })
      run = []
    }
    for (const instance of frames) {
      const previous = run.at(-1)
      if (previous && instance.frame !== previous.frame + 1) close()
      run.push(instance)
    }
    close()
  }
  return episodes.sort((a, b) => a.firstFrame - b.firstFrame)
}

export interface CaseTotals {
  readonly episodes: number
  readonly frames: number
  readonly maxFrames: number
}

export function caseTotals(episodes: readonly CoverEpisode[]) {
  const totalsFor = (caseId: CoverCase): CaseTotals => {
    const mine = episodes.filter((episode) => episode.caseId === caseId)
    return {
      episodes: mine.length,
      frames: mine.reduce((sum, episode) => sum + episode.frames, 0),
      maxFrames: Math.max(0, ...mine.map((episode) => episode.frames)),
    }
  }
  return {
    'landed-first': totalsFor('landed-first'),
    'landed-before-lift': totalsFor('landed-before-lift'),
    'held-on-page': totalsFor('held-on-page'),
  }
}

// ── the landing bound ─────────────────────────────────────────────
//
// The landing law lands a Surface below once it has waited its bound for the Surface above
// (decisions.md #111), so a cover that begins after that is the law releasing it. It lasts
// until the Surface above finishes its lift. By then the lift has run 2 s, so its capture
// wait (#65) is over, and what remains is the material build, padding and texture upload
// that surfaceTick.ts waits on. No code bounds that time, and it slows with the runner as
// its submissions do, so the limit is measured, and counted in submissions after a grace
// period. Such covers ran 1 submission in all on CI (run 48849384307, 511 ms apart), and at
// most 2 more than 500 ms after their first on m2 under load (2026-12-11); 4 is twice that.
// The limit grows with the time between submissions: a glass stalled 8 s fails it in 4 of
// 4 switches 17 ms apart, and in 2 of 4 under that load. A page hold has no bound of its
// own, so a held-on-page cover after the bound is limited only by the land deadline in
// switchVerdict.mjs.
export const BOUND_COVER_GRACE_MS = 500
export const BOUND_COVER_SUBMISSIONS = 4

export function coverWaitedOut(instance: CoverInstance, boundMs: number): boolean {
  return instance.coverWaitMs >= boundMs
}

export function submissionsPast(episode: CoverEpisode, frameTimes: readonly number[], graceMs: number): number {
  const start = frameTimes[episode.firstFrame]
  let past = 0
  for (let frame = episode.firstFrame; frame < episode.firstFrame + episode.frames; frame++) {
    const t = frameTimes[frame]
    if (start === undefined || t === undefined || t - start > graceMs) past++
  }
  return past
}

export function overlongBoundCovers(episodes: readonly CoverEpisode[], frameTimes: readonly number[]): CoverEpisode[] {
  return episodes.filter((episode) =>
    episode.caseId !== 'held-on-page' && submissionsPast(episode, frameTimes, BOUND_COVER_GRACE_MS) > BOUND_COVER_SUBMISSIONS)
}
