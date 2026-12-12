// element-capture page — builds a kept copy of each hostile page element by
// one of the candidate copy laws, captures the copy with the installed
// engine, and compares the capture canvas with the page's own pixels.
//
// The question (the element-capture plan's first stage, 2026-12-12): can a
// library-kept visual copy of an element the developer owns match the page
// pixel for pixel? Two families of law are measured. The root binding's
// copy (elementCapture.tsx copyElementForCapture: every computed property
// inlined, ::before/::after as rules, parked at <body>), boxed by
// offsetWidth, by untransformedBox, or by untransformedBox at the page box's
// sub-pixel phase (copyLaws.ts). And the /gpu structural clone (domSnapshot.ts
// cloneVisualSnapshot: markup and live state only, styled by the page's
// cascade because its host is docked beside the element, as surfacePortal.tsx
// docks a Surface's).
//
// Ownership: this page builds copies, captures them and compares pixels it
// is handed. run.mjs owns the browser, the screenshots, and the verdicts.

import { captureAvailable, captureEngine, createDomTextureSource, setCaptureEngine, type DomTextureSource } from '@munari/core'
import { snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { applyCopyScrolls } from '../../packages/react/src/primitives/domSnapshot'
import { dockSourceHost } from '../../packages/react/src/gpu/surfaceDom'
import { settle, waitFor } from '../capture-engines/sourceTiming'
import { timing } from './buildTiming'
import { applyHold, build, releaseHold, type Built, type Law } from './copyLaws'
import { mountFixture } from './fixtureContent'
import { compare, pageChanged, setPageCondition, storeTruth, type HeldPixels, type PageCondition } from './pixelCompare'

const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') setCaptureEngine(snapdomCaptureEngine)
mountFixture()

// ── one capture at a time ────────────────────────────────────────────────

interface Held extends HeldPixels {
  readonly source: DomTextureSource
  readonly dock: HTMLElement | null
}

let held: Held | null = null

function targetOf(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-ec-target="${CSS.escape(id)}"]`)
  if (!element) throw new Error(`No target ${id}`)
  return element
}

async function capture(id: string, law: Law, strip: boolean, heldInner: boolean) {
  release()
  const target = targetOf(id)
  const inner = heldInner ? target.querySelector<HTMLElement>('[data-ec-inner]') : null
  if (heldInner && !inner) throw new Error(`${id} has no inner target to hold`)
  if (inner) applyHold(inner)
  let built: Built
  try {
    built = build(target, law, strip)
  } finally {
    if (inner) releaseHold(inner)
  }
  const scale = devicePixelRatio
  const source = createDomTextureSource(built.root, built.size[0], built.size[1], { label: `ec-${id}-${law}`, scale })
  let dock: HTMLElement | null = null
  if (built.dockBeside) {
    dock = document.createElement('div')
    dock.style.cssText = 'display:contents;pointer-events:none'
    built.dockBeside.before(dock)
    dockSourceHost(source, dock)
  }
  applyCopyScrolls(built.scrolls)
  await waitFor(() => source.painted(), 15_000, `first paint of ${id} by ${law}`)
  await document.fonts.ready
  await settle(source)
  const context = source.canvas.getContext('2d')
  if (!context) throw new Error('The capture canvas has no 2D context')
  const pixels = context.getImageData(0, 0, source.canvas.width, source.canvas.height)
  held = {
    source, dock, pixels, phase: built.phase,
    store: [source.canvas.width, source.canvas.height],
    boxStore: source.boxStore(),
    rasterScale: source.rasterScale(),
  }
  const drift = layoutDrift(target, built.copyRoot)
  return {
    ...drift,
    buildMs: built.buildMs,
    size: built.size,
    store: held.store,
    boxStore: held.boxStore,
    rasterScale: held.rasterScale,
    paints: source.paintCount(),
    docked: dock !== null,
  }
}

/**
 * How far the copy's layout strays from the page's: the largest difference,
 * in CSS px, between an element's box (or a text node's first line box)
 * relative to the target and its copy's relative to the copy root.
 */
function layoutDrift(target: Element, copyRoot: Element) {
  const pageRoot = target.getBoundingClientRect()
  const copyRootBox = copyRoot.getBoundingClientRect()
  const boxes = (root: Element) => {
    const out: { label: string; box: DOMRect }[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
      if (node instanceof Element) out.push({ label: node.localName, box: node.getBoundingClientRect() })
      else if (node.textContent?.trim()) {
        const range = document.createRange()
        range.selectNodeContents(node)
        const first = range.getClientRects()[0]
        if (first) out.push({ label: `"${node.textContent.trim().slice(0, 24)}"`, box: first })
      }
    }
    return out
  }
  const page = boxes(target)
  const copy = boxes(copyRoot)
  if (page.length !== copy.length) return { drift: Number.NaN, worst: `${page.length} page boxes, ${copy.length} copied` }
  let drift = 0
  let worst = ''
  page.forEach((p, i) => {
    const c = copy[i]
    if (!c) return
    const d = Math.max(
      Math.abs((p.box.left - pageRoot.left) - (c.box.left - copyRootBox.left)),
      Math.abs((p.box.top - pageRoot.top) - (c.box.top - copyRootBox.top)),
      Math.abs(p.box.width - c.box.width),
      Math.abs(p.box.height - c.box.height),
    )
    if (d > drift) { drift = d; worst = `${p.label} #${i}` }
  })
  return { drift, worst }
}

function release(): void {
  if (!held) return
  held.source.dispose()
  held.dock?.remove()
  held = null
}

const targets = () => [...document.querySelectorAll<HTMLElement>('[data-ec-target]')]
  .filter(element => !element.closest('[data-ec-cms-offstage]'))
  .map(element => element.getAttribute('data-ec-target') ?? '')

async function ready() {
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
    imageDecoded: Boolean(image?.complete && image.naturalWidth > 0),
  }
}

Object.assign(globalThis, { __elementCapture: {
  ready, targets, capture, release, setPageCondition, storeTruth, pageChanged, timing,
  compare: (id: string, condition: PageCondition) => compare(held, id, condition),
} })
