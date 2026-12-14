// Webfont embedding for snapDOM captures — read once per stylesheet, spliced
// into the renderer's font stylesheet.
//
// The law: a capture carries the same font bytes the page rendered with, and
// pays to encode them exactly once.
//
// The fault, measured 2026-09-11 in Safari 18.6 on Genie's scheda window at
// dpr 2: snapDOM's own font pass re-derives and re-embeds the whole webfont on
// every capture, and on WebKit it also runs a font-warm probe twice per
// capture, each awaiting two animation frames. Turning snapDOM's pass off and
// supplying the same faces from here took a capture from 44.7 ms to 26.3 ms and
// throughput from 22.8/s to 38.4/s — interleaved paired blocks inside one page
// load, four clean blocks each, distributions not overlapping (base 43.2-46.3,
// here 24.7-28.0). Both conditions emit five `@font-face` rules and the same
// payload, 311 KB against 310 KB, which is what says the speed did not come out
// of fidelity. The probe's four frames were confirmed separately by their
// signature: `ut()` pairs each `requestAnimationFrame` with a
// `setTimeout(_, 1000)`, and 4.47 of those landed per capture across three runs.
//
// Not a win on its own. Measured again 2026-09-12 at 30 fps, the same
// change took a capture from 137 to 14 ms and made the scene WORSE: the gap
// paces from a capture's end, so a live source spent the saving on more
// captures, and the probe's frames had been the only yield inside one. The
// live period paces a live source from each capture's start, so the saving
// is no longer spent on more captures (decisions.md #62).
//
// Why the faces are chosen per capture rather than all embedded: a family
// often ships pre-split by `unicode-range` (the lab's do), and inside an SVG
// image every byte is inline, so a range that no glyph in this subtree needs
// is pure payload. Selecting by used codepoints keeps a Latin panel at its
// Latin subset. The ENCODING is what is cached — selection is a set
// intersection over already-encoded strings.
//
// Why an SVG image needs this at all: an SVG loaded through `<img>` fetches
// nothing, so a `src: url(/fonts/...)` reference resolves to no font and the
// capture rasterizes with fallback metrics. Embedding is not an optimization
// here, it is the only way the right glyphs appear.
//
// Ownership: this module owns the `@font-face` text a capture carries.
// `snapdom.ts` owns the snapDOM call and turns snapDOM's own font pass off.
// The document owns which faces exist; this module never writes to it.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { encodeFace, type EncodedFace } from './snapdomFontEncoding'
import { warmFaces, type EmbeddedFace } from './snapdomFontWarmup'
import { authorPseudoSelectors, matchesAny, type Pseudo } from './primitives/elementCopyStyle'
import { generatedPseudos } from './primitives/generatedContent'
import {
  CARRIED_DESCRIPTORS,
  declaredFaces,
  firstUrl,
  fontFaceSelection,
  isImport,
  parseRanges,
  selectionKey,
  unquote,
  type DeclaredFace,
  type Ranges,
} from './snapdomDeclaredFaces'

/**
 * Encode each declared face the document has loaded, now and as more load, so
 * a capture finds the faces its text uses already encoded. A face the page has
 * not loaded is encoded when a capture first needs it. Encoding every declared
 * face fetched all 18 of the lab's font files, 384 KB, and delayed the snapDOM
 * postcard's ready mark from 13.6 s to 16.5 s at 100 KB/s (m2, 2026-12-13).
 * Each face is warmed on its own `loaded`, because `loadingdone` waits for
 * every face in flight, so one slow face would hold back the rest.
 */
export function warmCaptureFonts(doc: Document = document): void {
  const warm = (loaded: FontFace) => {
    const selection = fontFaceSelection(loaded)
    void declaredFaces(doc).then((faces) => {
      for (const face of faces) if (face.selection === selection) void encodeFace(face.url)
    })
  }
  const watched = new WeakSet<FontFace>()
  const watch = () => {
    for (const face of doc.fonts) {
      if (face.status === 'unloaded' || watched.has(face)) continue
      watched.add(face)
      face.loaded.then(() => warm(face), () => {})
    }
  }
  watch()
  // `loading` comes only when the set starts loading; `loadingdone` catches a face that started meanwhile.
  doc.fonts.addEventListener('loading', watch)
  doc.fonts.addEventListener('loadingdone', watch)
}

/** Input types that draw no text from their `value`. */
const UNDRAWN_VALUE_TYPES = new Set(['checkbox', 'radio', 'color', 'range', 'file', 'hidden', 'image'])

/**
 * Every codepoint the subtree draws: its text nodes, plus field values and
 * placeholders, which are not text nodes. Counting text nodes alone, a clip
 * holding only a text field found no codepoints and embedded no face, so the
 * field rasterized in a fallback font (2026-10-18).
 */
function usedCodepoints(root: Element): Set<number> {
  const points = new Set<number>()
  const add = (text: string) => {
    for (const char of text) points.add(char.codePointAt(0) ?? 0)
  }
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) add(node.nodeValue ?? '')
  for (const field of [root, ...root.querySelectorAll('input, textarea')]) {
    if (field instanceof HTMLTextAreaElement) add(`${field.value}${field.placeholder}`)
    if (field instanceof HTMLInputElement && !UNDRAWN_VALUE_TYPES.has(field.type)) add(`${field.value}${field.placeholder}`)
  }
  return points
}

/**
 * Families resolved by the live subtree or clip (`getComputedStyle` on the
 * live tree, never the clone's deduped classes: reading `clone.style.fontFamily`
 * matched zero faces — 41 KB vs snapDOM's 311 KB, 2026-09-11). Clips also read
 * intersecting ancestors.
 */
type FontClip = { x: number; y: number; width: number; height: number }

/** The boxes `::first-letter` and `::first-line` apply to. */
const BLOCK_CONTAINER = new Set(['block', 'flow-root', 'list-item', 'inline-block', 'table-cell', 'table-caption'])

/**
 * Adds the families of an element and each pseudo-element it draws. A
 * pseudo-element can use a face no element does: a `::first-letter` drop cap
 * drew in a fallback face (probe:element-capture, 2026-12-12). Only an
 * author rule gives `::first-letter`, `::first-line`, `::marker` or
 * `::placeholder` a family of its own; without one each inherits the
 * element's, so it is read only where such a rule matches.
 */
function addFamiliesOf(element: Element, view: Window, authored: AuthoredPseudo, add: (value: string) => void): void {
  const style = view.getComputedStyle(element)
  add(style.fontFamily)
  for (const generated of generatedPseudos(element, view)) add(generated.fontFamily)
  const read = (pseudo: Pseudo) => { if (authored(element, pseudo)) add(view.getComputedStyle(element, `::${pseudo}`).fontFamily) }
  if (BLOCK_CONTAINER.has(style.display)) {
    read('first-letter')
    read('first-line')
  }
  if (style.display === 'list-item') read('marker')
  if ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.placeholder) read('placeholder')
}

type AuthoredPseudo = (element: Element, pseudo: Pseudo) => boolean

/** Whether an author rule styles each pseudo-element of an element, from the document's sheets read once. */
function authoredPseudos(doc: Document): AuthoredPseudo {
  const selectors = authorPseudoSelectors(doc)
  return (element, pseudo) => {
    const matching = selectors.get(pseudo)
    return matching !== undefined && matchesAny(element, matching)
  }
}

function usedFamilies(root: Element, clip?: FontClip | 'viewport' | null): Set<string> {
  const families = new Set<string>()
  const view = root.ownerDocument.defaultView
  if (!view) return families
  const add = (value: string) => {
    for (const name of value.split(',')) {
      const trimmed = unquote(name.trim())
      if (trimmed) families.add(trimmed.toLowerCase())
    }
  }
  const nodes = [root, ...root.querySelectorAll('*')]
  const authored = authoredPseudos(root.ownerDocument)
  if (!clip || clip === 'viewport') {
    for (const element of nodes) addFamiliesOf(element, view, authored, add)
    return families
  }
  const left = clip.x - view.scrollX, top = clip.y - view.scrollY
  const right = left + clip.width, bottom = top + clip.height
  const selected = new Set<Element>([root])
  for (const element of nodes) {
    const rect = element.getBoundingClientRect()
    if (rect.right <= left || rect.left >= right || rect.bottom <= top || rect.top >= bottom) continue
    for (let node: Element | null = element; node && root.contains(node); node = node.parentElement) selected.add(node)
  }
  for (const element of selected) addFamiliesOf(element, view, authored, add)
  return families
}

function intersects(
  ranges: readonly (readonly [number, number])[] | null,
  points: Set<number>,
): boolean {
  if (!ranges) return true
  for (const point of points) {
    for (const [low, high] of ranges) if (point >= low && point <= high) return true
  }
  return false
}

/**
 * Which declared faces this subtree needs. Exported so tests can verify the
 * chosen set directly — selecting nothing silently ships fallback glyphs.
 */
export function chooseFaces<T extends { family: string; ranges: Ranges }>(
  all: readonly T[],
  families: ReadonlySet<string>,
  codepoints: Set<number>,
): T[] {
  return all.filter(
    (face) => families.has(face.family.toLowerCase()) && intersects(face.ranges, codepoints),
  )
}

const fontFaceCss = (face: DeclaredFace, encoded: EncodedFace) =>
  `@font-face{font-family:'${face.family}';${face.descriptors}src:url(${encoded.data}) format('${encoded.format}');}`

export async function inputFontsEmbedded(field: HTMLInputElement, svg: XMLDocument): Promise<boolean> {
  try {
    const doc = field.ownerDocument
    const familyText = getComputedStyle(field).fontFamily
    if (!familyText || familyText.includes('\\')) return false
    const families = new Set((familyText.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [])
      .map((name) => unquote(name.trim()).toLowerCase()))
    const points = new Set(Array.from({ length: 95 }, (_, index) => index + 32))
    const faces: DeclaredFace[] = []
    const declaredCounts = new Map<string, number>()
    const visited = new Set<CSSStyleSheet>()
    const visitRules = (rules: CSSRuleList, base: string): boolean => {
      for (const rule of Array.from(rules)) {
        if (isImport(rule)) {
          if (!rule.styleSheet || !visitSheet(rule.styleSheet)) return false
          continue
        }
        if (!(rule instanceof CSSFontFaceRule)) {
          if ('cssRules' in rule && (!(rule.cssRules instanceof CSSRuleList) || !visitRules(rule.cssRules, base))) return false
          continue
        }
        const style = rule.style
        const family = unquote(style.getPropertyValue('font-family').trim())
        if (!families.has(family.toLowerCase())) continue
        const rangeText = style.getPropertyValue('unicode-range')
        const ranges = rangeText ? parseRanges(rangeText) : null
        if (!intersects(ranges, points)) continue
        const src = style.getPropertyValue('src')
        const url = firstUrl(src, base)
        if (!url || /\blocal\s*\(/i.test(src)) return false
        const descriptors = CARRIED_DESCRIPTORS.map((name) => {
          const value = style.getPropertyValue(name)
          return value ? `${name}:${value};` : ''
        }).join('')
        const selection = selectionKey(family, style.getPropertyValue('font-style'), style.getPropertyValue('font-weight'),
          style.getPropertyValue('font-stretch'), rangeText)
        faces.push({ family, descriptors, url, ranges, selection })
        declaredCounts.set(selection, (declaredCounts.get(selection) ?? 0) + 1)
      }
      return true
    }
    const visitSheet = (sheet: CSSStyleSheet): boolean => {
      if (visited.has(sheet)) return true
      visited.add(sheet)
      return visitRules(sheet.cssRules, sheet.href ?? doc.baseURI)
    }
    const adopted = 'adoptedStyleSheets' in doc ? doc.adoptedStyleSheets : []
    for (const sheet of new Set([...Array.from(doc.styleSheets), ...adopted])) {
      if (!visitSheet(sheet)) return false
    }
    const liveCounts = new Map<string, number>()
    for (const face of doc.fonts) {
      if (!families.has(unquote(face.family.trim()).toLowerCase()) || !intersects(parseRanges(face.unicodeRange), points)) continue
      const selection = fontFaceSelection(face)
      liveCounts.set(selection, (liveCounts.get(selection) ?? 0) + 1)
    }
    if (liveCounts.size !== declaredCounts.size || Array.from(liveCounts).some(([key, count]) => declaredCounts.get(key) !== count)) return false
    const css = Array.from(svg.querySelectorAll('style'), (style) => style.textContent ?? '').join('\n')
    const embedded = await Promise.all(faces.map(async (face) => {
      const encoded = await encodeFace(face.url)
      return encoded !== null && css.includes(fontFaceCss(face, encoded))
    }))
    return embedded.every(Boolean)
  } catch {
    return false
  }
}

/** The faces this clone needs (none when system fonts suffice). */
async function embeddedFacesFor(
  live: Element,
  clone: Element,
  doc: Document,
  onUnreadable?: (href: string) => void,
  clip?: FontClip | 'viewport' | null,
): Promise<EmbeddedFace[]> {
  const all = await declaredFaces(doc, onUnreadable)
  if (all.length === 0) return []
  // Families from live styles; codepoints from the clone (earlier plugins may inject text).
  const families = usedFamilies(live, clip)
  const points = usedCodepoints(clone)
  if (points.size === 0) return []
  const wanted = chooseFaces(all, families, points)
  const embedded = await Promise.all(
    wanted.map(async (face) => {
      const encoded = await encodeFace(face.url)
      return encoded ? { face, css: fontFaceCss(face, encoded) } : null
    }),
  )
  return embedded.filter((entry): entry is EmbeddedFace => entry !== null)
}

// beforeRender follows snapDOM's fontsCSS initialization. A separate clone
// stylesheet makes its style-interning pass parse the font payload again.
// snapDOM awaits beforeRender before it serializes, so the warm-up finishes
// before any decode of this capture: `rasterize`, the full-background split,
// and the input SVG reuse, whose faces are a subset of an earlier capture's.
export function fontEmbedPlugin(onUnreadable?: (href: string) => void): SnapdomPlugin {
  return {
    name: 'munari-font-embed',
    pure: true,
    async beforeRender(context) {
      const clone = context.clone
      const live = context.element
      if (!(clone instanceof Element) || !(live instanceof Element)) return
      const doc = live.ownerDocument
      const faces = await embeddedFacesFor(live, clone, doc, onUnreadable, context.clip)
      context.fontsCSS = faces.map(({ css }) => css).join('')
      if (faces.length > 0) await warmFaces(doc, faces)
    },
  }
}
