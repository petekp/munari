// Stress engine — what the capture engine, the support checks and the status
// sentences say on every entry, and what installing another engine does to
// sources that already exist.
//
// The law: one capture engine is installed per document and every entry asks
// the same one (decisions.md #60), so `captureEngine()`, `supportsCapture()`
// and `paintStats()` agree across the root, `/advanced`, `/gpu` and
// `/snapdom`. Installing an engine changes only the sources built after it;
// a live source keeps the engine it was made with (the `setCaptureEngine`
// contract, docs/capture-engines.md). The capability check runs before a
// source is built (#12). Every status code has an English sentence, and both
// entries give the same one (#117). The page's browser refusal is the
// Surface's own refusal where the browser causes it, and the root and `/gpu`
// hooks read the same page answer (#130).
//
// Ownership: the harness judges; this section owns the fixture, restores the
// engine it found before it ends, and disposes every source it makes.

import { useEffect, useRef } from 'react'
import {
  formatSurfaceStatusReason as formatRoot, supportsCapture as supportsCaptureRoot, useCaptureSupport as useCaptureSupportRoot,
  useSurfaceBrowserRefusal as useSurfaceBrowserRefusalRoot, type SurfaceStatusCode,
} from '@petepetrash/munari'
import {
  captureAvailable, captureEngine as captureEngineAdvanced, createDomTextureSource, htmlInCanvasEngine, paintStats as paintStatsAdvanced,
  setCaptureEngine, UnsupportedPlatformError, type CaptureEngine, type DomTextureSource,
} from '@petepetrash/munari/advanced'
import {
  captureEngine as captureEngineGpu, formatSurfaceStatusReason as formatGpu, paintStats as paintStatsGpu, Surface, SurfaceCanvas,
  supportsCapture as supportsCaptureGpu, useCaptureSupport as useCaptureSupportGpu, useSurfaceBrowserRefusal,
  type SurfaceBrowserRefusal, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import { enableSnapdomCapture, snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { useStressScript, type StressSectionProps } from './stressHarness'

const CANVAS_ID = 'stress-engine'
const SOURCES_PER_PRESSURE = 4
const SOURCE_WIDTH = 40
const SOURCE_HEIGHT = 20
const READY_LIMIT_MS = 10_000
const STATUS_LIMIT_MS = 5_000
// A sentence starts with a capital and ends with a full stop; the table's
// own entries all do (surfaceStatusMessages.ts).
const SENTENCE = /^[A-Z`].*[.]$/s

export const CHECKS = [
  'the root, /advanced and /gpu name the engine the page captures with',
  'the root and /gpu answer the support question alike, as functions and as hooks',
  'sources are listed by every entry from creation to dispose, each with the engine that built it',
  'the capability check decides before a source is built',
  'every status code formats to its own sentence, the same on both entries',
  'the snapDOM engine reports what it declares',
  'installing an engine changes every entry and leaves live sources on theirs',
  'the page browser refusal is the Surface refusal the browser causes',
] as const

// Every status code, so a code added to the vocabulary fails the typecheck here until it is listed.
const STATUS_CODES = {
  'canvas-missing': true,
  preparing: true,
  offscreen: true,
  'capture-unavailable': true,
  'adapter-unavailable': true,
  'renderer-unavailable': true,
  'material-unavailable': true,
  'material-attributes-missing': true,
  'software-rendering': true,
  'live-fallback': true,
  'form-explicit-association': true,
  'form-owner-outside': true,
  'form-unowned-radio': true,
  'unsupported-content': true,
  'video-unsupported': true,
  'video-capture-engine': true,
  'video-move-unavailable': true,
  'video-controls': true,
  'video-captions': true,
  'video-encrypted': true,
  'video-source-unavailable': true,
  'video-cross-origin': true,
  'video-frame-unavailable': true,
  'video-preparation-unavailable': true,
  'table-part': true,
  'counter-outside': true,
  'content-too-large': true,
  'no-single-box': true,
  'placement-scroll': true,
  'placement-transform': true,
  'placement-effect': true,
} satisfies Record<SurfaceStatusCode, true>

/** What the hooks answered once mounted. */
interface HookReadings {
  rootSupport: boolean | null
  gpuSupport: boolean | null
  refusal: SurfaceBrowserRefusal | null
  rootRefusal: SurfaceBrowserRefusal | null
}

function Readers({ readings }: { readings: HookReadings }) {
  const rootSupport = useCaptureSupportRoot()
  const gpuSupport = useCaptureSupportGpu()
  const refusal = useSurfaceBrowserRefusal()
  const rootRefusal = useSurfaceBrowserRefusalRoot()
  useEffect(() => {
    readings.rootSupport = rootSupport
    readings.gpuSupport = gpuSupport
    readings.refusal = refusal
    readings.rootRefusal = rootRefusal
  }, [readings, rootSupport, gpuSupport, refusal, rootRefusal])
  return null
}

function makeSource(label: string): DomTextureSource {
  return createDomTextureSource(`<div style="width:${SOURCE_WIDTH}px;height:${SOURCE_HEIGHT}px">${label}</div>`, SOURCE_WIDTH, SOURCE_HEIGHT, { label })
}

function labelsOf(entries: readonly { readonly label: string }[]): string[] {
  return entries.map((entry) => entry.label).sort()
}

function engineOf(label: string): string | undefined {
  return paintStatsAdvanced().find((entry) => entry.label === label)?.engine
}

/** The browser-caused refusal a Surface's own status reports, or null (decisions.md #130). */
const BROWSER_REFUSALS: ReadonlySet<SurfaceStatusCode> = new Set<SurfaceStatusCode>([
  'capture-unavailable', 'adapter-unavailable', 'renderer-unavailable', 'software-rendering', 'video-capture-engine', 'video-move-unavailable',
])

export default function EngineSection({ ctx, finish }: StressSectionProps) {
  const readings = useRef<HookReadings>({ rootSupport: null, gpuSupport: null, refusal: null, rootRefusal: null }).current
  const status = useRef<SurfaceStatus | null>(null)
  const ready = useRef(false)

  useStressScript(ctx, finish, () => runEngine({ ctx, readings, status, ready }))

  return (
    <div style={{ position: 'relative', minHeight: 120 }}>
      <Readers readings={readings} />
      <SurfaceCanvas id={CANVAS_ID} frameloop="demand" softwareRendering="allow" pointerMode="surfaces"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
        onReady={() => { ready.current = true }} />
      <Surface canvasId={CANVAS_ID} inScene onStatusChange={(next) => { status.current = next }}>
        <div style={{ width: 160, height: 90 }}>
          <video muted playsInline preload="none" width={160} height={90} aria-label="Engine probe video" />
        </div>
      </Surface>
    </div>
  )
}

async function installOverLiveSource(ctx: StressSectionProps['ctx'], original: CaptureEngine, sources: DomTextureSource[]): Promise<void> {
  const originalName = original.name
  const capable = ctx.engine !== 'none'
  if (capable) sources.push(makeSource('stress-engine-before'))
  const beforeEngine = engineOf('stress-engine-before')

  enableSnapdomCapture()
  const preferred = htmlInCanvasEngine.available() ? 'html-in-canvas' : 'snapdom'
  const afterDefault = captureEngineAdvanced().name
  enableSnapdomCapture({ always: true })
  const forced = [captureEngineAdvanced().name, captureEngineGpu().name]
  const forcedAvailable = [supportsCaptureRoot(), supportsCaptureGpu()]
  sources.push(makeSource('stress-engine-after'))
  const afterEngine = engineOf('stress-engine-after')
  const stillBefore = engineOf('stress-engine-before')

  for (const source of sources.splice(0)) source.dispose()
  setCaptureEngine(original)
  const restored = captureEngineAdvanced() === original && captureEngineGpu() === original
  const keptEarlier = !capable || (beforeEngine === originalName && stillBefore === originalName)
  const pass = afterDefault === preferred && forced.every((name) => name === 'snapdom') && forcedAvailable.every(Boolean) && keptEarlier && afterEngine === 'snapdom' && restored
  ctx.check('installing an engine changes every entry and leaves live sources on theirs', pass, pass
    ? `default install gave ${afterDefault}, always gave snapdom on both entries, ${capable ? `the earlier ${originalName} source stayed ${stillBefore}, ` : ''}the later source is snapdom, and installing the first engine again restored it`
    : `restored ${restored}, default ${afterDefault} (expected ${preferred}), forced ${forced.join('/')}, support ${forcedAvailable.join('/')}, earlier source ${beforeEngine}→${stillBefore} (expected ${originalName}), later source ${afterEngine}`)
}

async function refusalAgreement(
  ctx: StressSectionProps['ctx'], supported: boolean,
  readings: HookReadings, status: { current: SurfaceStatus | null }, ready: { current: boolean },
): Promise<void> {
  const canvasReady = await ctx.until(() => ready.current, READY_LIMIT_MS)
  const seen = await ctx.until(() => status.current !== null, STATUS_LIMIT_MS)
  await ctx.frames(4)
  const reason = status.current?.supported === false ? status.current.reason : null
  const surfaceBrowserReason = reason !== null && BROWSER_REFUSALS.has(reason) ? reason : null
  const expected = !supported ? 'capture-unavailable' : ctx.engine === 'snapdom' ? 'video-capture-engine' : null
  const entriesAgree = readings.rootRefusal === readings.refusal
  const agrees = canvasReady && seen && entriesAgree && readings.refusal === surfaceBrowserReason && surfaceBrowserReason === expected
  ctx.check('the page browser refusal is the Surface refusal the browser causes', agrees, agrees
    ? `page (root and /gpu) and Surface all report ${expected ?? 'no browser refusal'} under ${ctx.engine}`
    : `page ${readings.refusal} (root ${readings.rootRefusal}), Surface reason ${reason}, expected ${expected}, canvas ready ${canvasReady}, status seen ${seen}`)
}

interface EngineRun {
  readonly ctx: StressSectionProps['ctx']
  readonly readings: HookReadings
  readonly status: { current: SurfaceStatus | null }
  readonly ready: { current: boolean }
}

type Ctx = StressSectionProps['ctx']

function checkEngineNames(ctx: Ctx, original: CaptureEngine, expectedName: string): void {
  const gpuEngine = captureEngineGpu()
  const same = gpuEngine === original
  const named = original.name === expectedName && gpuEngine.name === expectedName
  ctx.check('the root, /advanced and /gpu name the engine the page captures with', same && named, same && named
    ? `/advanced and /gpu both hold the ${original.name} engine the page reports`
    : `page ${ctx.engine}, /advanced ${original.name}, /gpu ${gpuEngine.name}, same object ${same}`)
}

async function checkSupportAnswers(run: EngineRun, supported: boolean): Promise<void> {
  const { ctx, readings } = run
  await ctx.until(() => readings.rootSupport !== null && readings.gpuSupport !== null, STATUS_LIMIT_MS)
  const functionAnswers = [supportsCaptureRoot(), supportsCaptureGpu(), captureAvailable()]
  const hookAnswers = [readings.rootSupport, readings.gpuSupport]
  const supportAgrees = [...functionAnswers, ...hookAnswers].every((answer) => answer === supported)
  ctx.check('the root and /gpu answer the support question alike, as functions and as hooks', supportAgrees, supportAgrees
    ? `all five answers are ${supported}`
    : `root ${functionAnswers[0]}, /gpu ${functionAnswers[1]}, captureAvailable ${functionAnswers[2]}, hooks ${hookAnswers.join('/')}, page expects ${supported}`)
}

async function checkSourceListing(ctx: Ctx, expectedName: string, supported: boolean): Promise<void> {
  const name = 'sources are listed by every entry from creation to dispose, each with the engine that built it'
  const idle = paintStatsAdvanced().length
  if (!supported) {
    ctx.check(name, paintStatsGpu().length === idle && idle === 0, `no capture engine here; both entries list ${idle} sources`)
    return
  }
  const count = SOURCES_PER_PRESSURE * ctx.pressure
  const sources = Array.from({ length: count }, (_, index) => makeSource(`stress-engine-${index}`))
  try {
    const expected = JSON.stringify(sources.map((_, index) => `stress-engine-${index}`).sort())
    const fromAdvanced = paintStatsAdvanced().filter((entry) => entry.label.startsWith('stress-engine-'))
    const fromGpu = paintStatsGpu().filter((entry) => entry.label.startsWith('stress-engine-'))
    const listed = JSON.stringify(labelsOf(fromAdvanced)) === expected && JSON.stringify(labelsOf(fromGpu)) === expected
    const engines = [...fromAdvanced, ...fromGpu].every((entry) => entry.engine === expectedName)
    await ctx.frames(3)
    for (const source of sources) source.dispose()
    const left = paintStatsAdvanced().length - idle
    const leftGpu = paintStatsGpu().length - idle
    const pass = listed && engines && left === 0 && leftGpu === 0
    ctx.check(name, pass, pass
      ? `${count} sources listed by both entries as ${expectedName}, none left after dispose`
      : `listed ${fromAdvanced.length} and ${fromGpu.length} of ${count}, engines ${[...new Set(fromAdvanced.map((entry) => entry.engine))].join('/')}, ${left} left after dispose`)
  } finally {
    for (const source of sources) source.dispose()
  }
}

function checkCapabilityRefusal(ctx: Ctx, original: CaptureEngine): void {
  const refusal = 'Stress engine refusal.'
  const canvasesBefore = document.querySelectorAll('canvas').length
  const sourcesBefore = paintStatsAdvanced().length
  setCaptureEngine({ ...original, available: () => false, refusal })
  let thrown: Error | null = null
  let offered: boolean[] = []
  try {
    offered = [supportsCaptureRoot(), supportsCaptureGpu(), captureAvailable()]
    makeSource('stress-engine-refused').dispose()
  } catch (error) {
    thrown = error instanceof Error ? error : new Error(String(error))
  } finally {
    setCaptureEngine(original)
  }
  const refused = thrown instanceof UnsupportedPlatformError && thrown.message === refusal
  const built = paintStatsAdvanced().length - sourcesBefore
  const orphans = document.querySelectorAll('canvas').length - canvasesBefore
  const decided = refused && built === 0 && orphans === 0 && offered.every((answer) => !answer)
  ctx.check('the capability check decides before a source is built', decided, decided
    ? 'an engine that cannot run made every entry answer unsupported, refused with its sentence, and built no source or canvas'
    : `threw ${thrown ? `${thrown.name}: ${thrown.message.slice(0, 60)}` : 'nothing'}, sources built ${built}, canvases left ${orphans}, support answers ${offered.join('/')}`)
}

function checkStatusSentences(ctx: Ctx): void {
  // SAFETY: STATUS_CODES `satisfies Record<SurfaceStatusCode, true>`, so its keys are exactly the codes.
  const codes = Object.keys(STATUS_CODES) as SurfaceStatusCode[]
  const sentences = codes.map((code) => ({ code, root: formatRoot(code), gpu: formatGpu(code) }))
  const unformed = sentences.filter((entry) => !SENTENCE.test(entry.root) || entry.root !== entry.gpu)
  const seen = new Map<string, string>()
  const repeated: string[] = []
  for (const entry of sentences) {
    const earlier = seen.get(entry.root)
    if (earlier) repeated.push(`${earlier} and ${entry.code}`)
    seen.set(entry.root, entry.code)
  }
  const pass = unformed.length === 0 && repeated.length === 0
  ctx.check('every status code formats to its own sentence, the same on both entries', pass, pass
    ? `${codes.length} codes each give one distinct sentence on both entries`
    : `${unformed.length} not a matching sentence: ${unformed.slice(0, 3).map((entry) => `${entry.code} "${entry.root.slice(0, 40)}"`).join('; ')}; repeated: ${repeated.slice(0, 3).join('; ')}`)
}

function checkSnapdomDeclaration(ctx: Ctx): void {
  const declared = snapdomCaptureEngine
  const declaredOk = declared.name === 'snapdom' && declared.available() && !declared.native && !declared.honorsSurfaceLive && declared.refusal.length > 0
  ctx.check('the snapDOM engine reports what it declares', declaredOk, declaredOk
    ? 'named snapdom, available in a document, not native, does not follow live parts, carries a refusal sentence'
    : `name ${declared.name}, available ${declared.available()}, native ${declared.native}, honorsSurfaceLive ${declared.honorsSurfaceLive}, refusal "${declared.refusal}"`)
}

async function runEngine(run: EngineRun): Promise<void> {
  const { ctx } = run
  const original = captureEngineAdvanced()
  const expectedName = ctx.engine === 'none' ? original.name : ctx.engine
  const supported = ctx.engine !== 'none'
  const sources: DomTextureSource[] = []
  try {
    checkEngineNames(ctx, original, expectedName)
    await checkSupportAnswers(run, supported)
    await checkSourceListing(ctx, expectedName, supported)
    checkCapabilityRefusal(ctx, original)
    checkStatusSentences(ctx)
    checkSnapdomDeclaration(ctx)
    await installOverLiveSource(ctx, original, sources)
    await refusalAgreement(ctx, supported, run.readings, run.status, run.ready)
  } finally {
    for (const source of sources.splice(0)) source.dispose()
    setCaptureEngine(original)
  }
}
