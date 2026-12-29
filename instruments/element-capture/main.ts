// element-capture page — builds the shipped kept copy of each hostile page
// element (elementCopy.ts buildElementCopy) or a deliberate fault on it,
// captures the copy with the installed engine, and compares the capture
// canvas with the page's own pixels over the element's box.
//
// The law under test: a copy with every computed style inlined exactly,
// laid out at the page box's sub-pixel phase in a store 2 CSS px larger,
// matches the page pixel for pixel when the store is drawn with its top left
// at the element's rect less the copy's box offset (decisions.md #123).
//
// Ownership: this page builds copies, captures them and compares pixels it
// is handed. run.mjs owns the browser, the screenshots, and the verdicts.

import { captureAvailable, captureEngine, createDomTextureSource, setCaptureEngine, setPageHeld, type DomTextureSource } from '@munari/core'
import { snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { applyCopyScrolls } from '../../packages/react/src/primitives/domSnapshot'
import { buildElementCopy, ElementCopyRefused } from '../../packages/react/src/primitives/elementCopy'
import { settle, waitFor } from '../capture-engines/sourceTiming'
import { timing } from './buildTiming'
import { build, type Law } from './copyLaws'
import { mountFixture } from './fixtureContent'
import { compare, pageChanged, storeTruth, type HeldPixels } from './pixelCompare'

const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') setCaptureEngine(snapdomCaptureEngine)
mountFixture()

const sheetFromElsewhere = params.get('sheet')
const sheetLoaded = sheetFromElsewhere && new Promise((resolve, reject) => {
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: sheetFromElsewhere, onload: resolve, onerror: reject }))
})

/** Whether script can read the rules of every sheet on the page. */
function readsEverySheet(): boolean {
  try {
    return [...document.styleSheets].every(sheet => sheet.cssRules.length >= 0)
  } catch {
    return false
  }
}

// ── one capture at a time ────────────────────────────────────────────────

interface Held extends HeldPixels {
  readonly source: DomTextureSource
}

let held: Held | null = null

function targetOf(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-ec-target="${CSS.escape(id)}"]`)
  if (!element) throw new Error(`No target ${id}`)
  return element
}

async function capture(id: string, law: Law, heldInner: boolean) {
  release()
  const target = targetOf(id)
  const inner = heldInner ? target.querySelector<HTMLElement>('[data-ec-inner]') : null
  if (heldInner && !inner) throw new Error(`${id} has no inner target to hold`)
  const holder = {}
  if (inner) setPageHeld(inner, holder, true)
  const started = performance.now()
  let built: Awaited<ReturnType<typeof build>>
  try {
    built = await build(target, law)
  } finally {
    if (inner) setPageHeld(inner, holder, false)
  }
  const buildMs = performance.now() - started
  const scale = devicePixelRatio
  const source = createDomTextureSource(built.wrapper, built.size[0], built.size[1], { label: `ec-${id}-${law}`, scale })
  applyCopyScrolls(built.scrolls)
  await waitFor(() => source.painted(), 15_000, `first paint of ${id} by ${law}`)
  await document.fonts.ready
  await settle(source)
  const context = source.canvas.getContext('2d')
  if (!context) throw new Error('The capture canvas has no 2D context')
  const pixels = context.getImageData(0, 0, source.canvas.width, source.canvas.height)
  // The store's top left stands where the page paints the box, less the box offset, on a whole device pixel.
  const rect = target.getBoundingClientRect()
  const { frame, box, paintShift } = built
  const painted = [rect.left + paintShift[0], rect.top + paintShift[1]] as const
  const origin = [Math.round((painted[0] - box.x) * scale), Math.round((painted[1] - box.y) * scale)] as const
  const shown = [(painted[0] + frame.x - box.x) * scale, (painted[1] + frame.y - box.y) * scale] as const
  held = {
    source, pixels, origin,
    frame: [shown[0], shown[1], shown[0] + frame.width * scale, shown[1] + frame.height * scale],
    store: [source.canvas.width, source.canvas.height],
    boxStore: source.boxStore(),
    rasterScale: source.rasterScale(),
  }
  return { buildMs, size: built.size, box: built.box, paintShift, frame, store: held.store, boxStore: held.boxStore, paints: source.paintCount() }
}

/** The status code buildElementCopy refuses a target with, or null when it builds. */
async function refusal(id: string) {
  try {
    await buildElementCopy(targetOf(id))
    return { code: null, message: '' }
  } catch (error) {
    if (error instanceof ElementCopyRefused) return { code: error.code, message: error.message }
    throw error
  }
}

function release(): void {
  if (!held) return
  held.source.dispose()
  held = null
}

const targets = () => [...document.querySelectorAll<HTMLElement>('[data-ec-target]')]
  .filter(element => !element.closest('[data-ec-cms-offstage]'))
  .map(element => element.getAttribute('data-ec-target') ?? '')

async function ready() {
  await sheetLoaded
  await document.fonts.ready
  const faces = await Promise.all([
    document.fonts.load("900 26px 'Bodoni Moda'"), document.fonts.load("15px 'Courier Prime'"),
    document.fonts.load("500 16px 'Archivo Narrow'"), document.fonts.load("21px 'Archivo'"),
  ])
  const image = document.querySelector<HTMLImageElement>('[data-ec-target="lazy-image"] img')
  await image?.decode().catch(() => undefined)
  return {
    available: captureAvailable(),
    engine: captureEngine().name,
    native: captureEngine().native,
    facesLoaded: faces.every(list => list.length > 0 && list.every(face => face.status === 'loaded')),
    sheetRead: readsEverySheet(),
    imageDecoded: Boolean(image?.complete && image.naturalWidth > 0),
  }
}

Object.assign(globalThis, { __elementCapture: {
  ready, targets, capture, release, refusal, storeTruth, pageChanged, timing,
  compare: (id: string) => compare(held, id),
} })
