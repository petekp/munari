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
