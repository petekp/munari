// Stress reveal — a SurfaceReveal group whose members come and go, and whose
// readiness arrives in the order the renderer prepares them, while no frame
// is submitted and while frames step one at a time.
//
// The law (decisions.md #108, #111): a section's HTML and its Surfaces'
// first color draws appear on one submission. Until that submission the
// section's HTML stays hidden and none of its members draws in the scene.
// Members added or removed while it waits join or leave the group; a section
// with no member left opens on the next submission. With `keepPrevious`, a
// content keeps the content it replaces on screen until its own section
// opens, so no frame shows both contents and none shows neither, and a key
// change while a content still waits discards the waiting content.
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. It holds the canvas on `frameloop="manual"`, so no submission
// happens until the script steps, and a deadline of 30 s can never be what
// opens a group.

import { useEffect, useRef, useState } from 'react'
import { stepGpuFrame, Surface, SurfaceCanvas, SurfaceReveal, type SurfaceFinish, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { aluminumBlue, glassFrosted, lacquerCrimson, velvetMidnight } from '../material-finishes/recipe/finishes'
import { CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, rgb } from './stressCard'
import { checkOutcome } from './stressFaults'
import { useStressScript, type StressSectionProps } from './stressHarness'

const CANVAS_ID = 'stress-reveal'
// Members per pressure step at the start of a group: 3 at pressure 1 and 24 at the cap of 8.
const MEMBERS_PER_PRESSURE = 3
// Frames of membership churn per pressure step before any frame is submitted.
const CHURN_FRAMES_PER_PRESSURE = 6
// A group's members stay inside the stage, so the section reads membership
// off screen sizes: 12 members of 150 px fill three rows of the 660 px stage.
const MAX_MEMBERS = 12
const MIN_MEMBERS = 4
const READY_LIMIT_MS = 10_000
const OPEN_LIMIT_MS = 15_000
// Longer than the section's own limit, so the group's deadline never opens it
// (decisions.md #108): only a submission that lands its members can.
const REVEAL_WAIT_MS = 30_000
const SEED = 0x5eed1234
// Iterations a member must stay requested before the group's opening is held
// to its draw: a member requested in the step that opens the group has not
// reported its preparation yet, so the group cannot be waiting for it
// (surfaceRevealSection.ts `status`).
const STABLE_ITERATIONS = 3
// A status reaches React one render after the draw that made it true, so the
// members are read this many frames after the content shows.
const STATUS_LAG_FRAMES = 2

export const CHECKS = [
  'canvas ready',
  'the group stays hidden and draws no member while members come and go before any submission',
  'no member draws in the scene while its content is hidden',
  'the content appears with every requested member in the scene',
  'every requested member reaches the scene once the group is open',
  'a replaced content stays shown until the new one opens and exactly one content shows on every frame',
  'a key change while a content waits discards the waiting content',
  'a content with no member opens on the next submission',
] as const

/** A small deterministic generator, so a failing order replays from its seed. */
function createRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Each member draws with one of these, so its first color draw waits on a
// different pipeline: a plain card, a coat, a sheen, anisotropy and a glass
// that samples the backdrop. Their readiness arrives in the order the
// renderer builds them, not the order members mount.
const FINISH_CHOICES: readonly (SurfaceFinish | undefined)[] = [undefined, lacquerCrimson, velvetMidnight, aluminumBlue, glassFrosted]

interface Member {
  readonly id: number
  readonly requested: boolean
  readonly finish: SurfaceFinish | undefined
}

function newMember(random: () => number, id: number, requested: boolean): Member {
  return { id, requested, finish: FINISH_CHOICES[Math.floor(random() * FINISH_CHOICES.length)] }
}

function MemberSurface({ member, statuses }: { member: Member; statuses: { current: Map<number, SurfaceStatus> } }) {
  const { id } = member
  useEffect(() => () => { statuses.current.delete(id) }, [id, statuses])
  return (
    <Surface canvasId={CANVAS_ID} inScene={member.requested} finish={member.finish} onStatusChange={(status) => { statuses.current.set(id, status) }}>
      <div data-stress-member={id} style={{ width: CARD_WIDTH, height: CARD_HEIGHT, background: rgb(CARD_COLORS.after), color: '#fff', font: '11px system-ui' }}>
        member {id}
      </div>
    </Surface>
  )
}

function isShown(content: Element): boolean {
  const style = getComputedStyle(content)
  return Number(style.opacity) > 0 && style.visibility !== 'hidden'
}

/** The keys of the contents a reader can see now. */
function shownKeys(root: HTMLElement): string[] {
  const keys: string[] = []
  for (const marker of root.querySelectorAll<HTMLElement>('[data-stress-content]')) {
    const content = marker.closest('[data-munari-reveal-content]')
    if (content && isShown(content)) keys.push(marker.dataset.stressContent ?? '')
  }
  return keys
}

interface Membership {
  members(): readonly Member[]
  requested(): Member[]
  settled(): Member[]
  churn(): void
  nextIteration(): number
  clear(): void
}

function createMembership(world: { readonly random: () => number; readonly first: readonly Member[] }, setMembers: (members: readonly Member[]) => void): Membership {
  const { random } = world
  let nextId = world.first.length
  let list: Member[] = [...world.first]
  let iteration = 0
  const changedAt = new Map<number, number>()
  const publish = () => setMembers([...list])
  const add = (requested: boolean) => { changedAt.set(nextId, iteration); list = [...list, newMember(random, nextId++, requested)]; publish() }
  const removeAny = () => {
    if (list.length === 0) return
    list = list.filter((_, index) => index !== Math.floor(random() * list.length))
    publish()
  }
  const flipAny = () => {
    if (list.length === 0) return
    const at = Math.floor(random() * list.length)
    changedAt.set(list[at]?.id ?? -1, iteration)
    list = list.map((member, index) => (index === at ? { ...member, requested: !member.requested } : member))
    publish()
  }
  const requested = () => list.filter((member) => member.requested)
  return {
    members: () => list,
    requested,
    settled: () => requested().filter((member) => iteration - (changedAt.get(member.id) ?? 0) >= STABLE_ITERATIONS),
    churn() {
      const roll = random()
      if (roll < 0.4 && list.length < MAX_MEMBERS) add(random() < 0.8)
      else if (roll < 0.55 && list.length > MIN_MEMBERS) removeAny()
      else if (roll < 0.75) flipAny()
    },
    nextIteration: () => ++iteration,
    clear() { list = []; publish() },
  }
}

interface Rig {
  readonly ctx: StressSectionProps['ctx']
  readonly host: HTMLElement
  readonly statuses: { readonly current: Map<number, SurfaceStatus> }
  readonly membership: Membership
  readonly setContentKey: (key: string) => void
}

const scenesIn = ({ statuses }: Rig) => [...statuses.current.values()].filter((status) => status.presentation === 'scene').length
const inScene = ({ statuses }: Rig, member: Member) => statuses.current.get(member.id)?.presentation === 'scene'

function describeMember({ statuses }: Rig, member: Member): string {
  const status = statuses.current.get(member.id)
  return `member ${member.id} ${status?.presentation ?? 'no status'} waiting for ${status?.waitingFor ?? 'nothing'} reason ${status?.reason ?? 'none'} finish ${member.finish ? 'yes' : 'no'}`
}

async function stepUntil({ ctx }: Rig, done: () => boolean, limitMs: number): Promise<boolean> {
  const limit = performance.now() + limitMs
  while (!ctx.signal.aborted && !done() && performance.now() < limit) {
    stepGpuFrame(CANVAS_ID)
    await ctx.frames(1)
  }
  return done()
}

async function checkHiddenWhileChurning(rig: Rig) {
  const { ctx, host, membership } = rig
  const churnFrames = CHURN_FRAMES_PER_PRESSURE * ctx.pressure
  let drewEarly = 0
  let shownEarly = 0
  let firstShown = ''
  for (let frame = 0; frame < churnFrames && !ctx.signal.aborted; frame++) {
    membership.nextIteration()
    membership.churn()
    await ctx.frames(1)
    drewEarly += scenesIn(rig)
    const nowShown = shownKeys(host).length
    shownEarly += nowShown
    if (nowShown > 0 && firstShown === '') firstShown = `frame ${frame}: ${membership.members().length} members, ${membership.requested().length} requested, ${scenesIn(rig)} in scene, host ${host.getAttribute('data-munari-reveal') ?? 'none'}`
  }
  ctx.check('the group stays hidden and draws no member while members come and go before any submission', drewEarly === 0 && shownEarly === 0,
    `${churnFrames} frames of churn, ${membership.members().length} members now, ${shownEarly} frames showed the content (first ${firstShown || 'never'}), ${drewEarly} member draws`)
}

async function checkOpening(rig: Rig) {
  const { ctx, host, membership } = rig
  let hiddenWithScene = 0
  let openedAt = -1
  let missingWhenShown: string[] = []
  let steps = 0
  const deadline = performance.now() + OPEN_LIMIT_MS
  while (!ctx.signal.aborted && openedAt < 0 && performance.now() < deadline) {
    membership.nextIteration()
    membership.churn()
    await ctx.frames(1)
    stepGpuFrame(CANVAS_ID)
    steps += 1
    await ctx.frames(1)
    const shown = shownKeys(host).includes('A')
    if (!shown && scenesIn(rig) > 0) hiddenWithScene += 1
    if (shown) {
      openedAt = steps
      await ctx.frames(STATUS_LAG_FRAMES)
      missingWhenShown = membership.settled().filter((member) => !inScene(rig, member)).map((member) => describeMember(rig, member))
    }
  }
  const opened = openedAt > 0
  checkOutcome(ctx, 'no member draws in the scene while its content is hidden', hiddenWithScene === 0 && opened,
    `${steps} steps, ${hiddenWithScene} frames showed a member while the content was hidden`, () => (opened ? `${steps} steps, ${hiddenWithScene} frames showed a member while the content was hidden` : `the group never opened in ${steps} steps`))
  checkOutcome(ctx, 'the content appears with every requested member in the scene', opened && missingWhenShown.length === 0,
    `opened at step ${steps} with ${membership.settled().length} settled requested members drawn`, () => (opened ? missingWhenShown.slice(0, 6).join('; ') : 'never opened'))
  const requested = () => membership.requested()
  const settled = await stepUntil(rig, () => requested().every((member) => inScene(rig, member)), OPEN_LIMIT_MS)
  checkOutcome(ctx, 'every requested member reaches the scene once the group is open', settled, `${requested().length} requested members report scene`,
    () => requested().filter((member) => !inScene(rig, member)).slice(0, 6).map((member) => describeMember(rig, member)).join('; '))
}

async function checkReplacement(rig: Rig) {
  const { ctx, host, membership, setContentKey } = rig
  const frameShows: string[][] = []
  const observe = () => { frameShows.push(shownKeys(host)) }
  membership.clear()
  setContentKey('B')
  const churnFrames = CHURN_FRAMES_PER_PRESSURE * ctx.pressure
  for (let frame = 0; frame < churnFrames && !ctx.signal.aborted; frame++) {
    membership.churn()
    await ctx.frames(1)
    observe()
  }
  membership.clear()
  setContentKey('C')
  await ctx.frames(2)
  observe()
  const cOpened = await stepUntil(rig, () => { observe(); return shownKeys(host).includes('C') }, OPEN_LIMIT_MS)
  await ctx.frames(2)
  observe()
  const oneEachFrame = frameShows.every((shown) => shown.length === 1)
  const handedOver = frameShows.some((shown) => shown[0] === 'A') && frameShows[frameShows.length - 1]?.[0] === 'C'
  ctx.check('a replaced content stays shown until the new one opens and exactly one content shows on every frame', cOpened && oneEachFrame && handedOver,
    `${frameShows.length} frames, shown per frame ${[...new Set(frameShows.map((shown) => shown.join('+') || 'none'))].join(', ')}; C ${cOpened ? 'opened' : 'never opened'}`)
  const bShown = frameShows.some((shown) => shown.includes('B'))
  ctx.check('a key change while a content waits discards the waiting content', !bShown, bShown ? 'content B showed' : 'content B never showed')
}

async function checkEmptyContent(rig: Rig) {
  const { ctx, host, membership, setContentKey } = rig
  membership.clear()
  setContentKey('D')
  await ctx.frames(2)
  const dOpened = await stepUntil(rig, () => shownKeys(host).includes('D'), OPEN_LIMIT_MS)
  checkOutcome(ctx, 'a content with no member opens on the next submission', dOpened, `D opened with no member, shown ${shownKeys(host).join('+')}`, () => 'D never opened')
}

export default function RevealSection({ ctx, finish }: StressSectionProps) {
  const statuses = useRef(new Map<number, SurfaceStatus>())
  const root = useRef<HTMLDivElement>(null)
  const ready = useRef(false)
  // The members mount with the canvas. A canvas that stood ready with an
  // empty content would submit once with the section holding no member, and
  // the section would open before any member existed (surfaceRevealSection.ts).
  const [world] = useState(() => {
    const random = createRandom(SEED)
    const first = Array.from({ length: MEMBERS_PER_PRESSURE * ctx.pressure }, (_, id) => newMember(random, id, true))
    return { random, first }
  })
  const [members, setMembers] = useState<readonly Member[]>(world.first)
  const [contentKey, setContentKey] = useState('A')

  useStressScript(ctx, finish, async () => {
    const canvasReady = await ctx.until(() => ready.current, READY_LIMIT_MS)
    ctx.check('canvas ready', canvasReady, canvasReady ? 'onReady fired' : `no onReady in ${READY_LIMIT_MS} ms`)
    const host = root.current
    if (!canvasReady || !host) return
    const rig: Rig = { ctx, host, statuses, membership: createMembership(world, setMembers), setContentKey }
    await ctx.frames(2)
    await checkHiddenWhileChurning(rig)
    await checkOpening(rig)
    await checkReplacement(rig)
    await checkEmptyContent(rig)
  })

  return (
    <div ref={root} className="stress-grid">
      <SurfaceCanvas id={CANVAS_ID} frameloop="manual" pointerMode="surfaces" softwareRendering="allow"
        style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        onReady={() => { ready.current = true }}>
        <SurfaceReveal contentKey={contentKey} keepPrevious maxWaitMs={REVEAL_WAIT_MS}>
          <div data-stress-content={contentKey} className="stress-grid">
            {members.map((member) => <MemberSurface key={member.id} member={member} statuses={statuses} />)}
          </div>
        </SurfaceReveal>
      </SurfaceCanvas>
    </div>
  )
}
