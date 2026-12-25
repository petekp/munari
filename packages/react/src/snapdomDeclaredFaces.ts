// Declared faces — the `@font-face` rules a document's stylesheets declare,
// read once per stylesheet into family, descriptors, URL, coverage and the key
// that selects each.
//
// The law: a declaration and the `FontFace` the document loaded for it share
// one selection key, so code that holds a loaded face can name the rule it
// came from, and the reverse.
//
// The fault: the capture warm-up encoded every declared face, which fetched all
// 18 of the lab's font files, 384 KB, before the snapDOM postcard's ready mark
// at 100 KB/s (m2, 2026-12-13). The selection key lets it take only the faces
// the document loaded.
//
// Ownership: this module reads declarations and never fetches font bytes.
// `snapdomFonts.ts` chooses the faces a capture embeds and warms them.

/** Inclusive codepoint pairs, or null for a face that declares no range. */
export type Ranges = readonly (readonly [number, number])[] | null

/** One `@font-face` the document declares, with its bytes not yet fetched. */
export interface DeclaredFace {
  family: string
  /** The descriptors to reproduce verbatim, minus `src`. */
  descriptors: string
  /** Absolute URL of the woff2/woff/ttf this face points at. */
  url: string
  /** Parsed `unicode-range`, or null when the face declares none (= all). */
  ranges: Ranges
  /** What selects the face, as `selectionKey` writes it, so a `FontFace` can name its declaration. */
  selection: string
}

/** What selects a face: family, style, weight, stretch and coverage, comparable between a declaration and its `FontFace`. */
function selectionKey(family: string, style: string, weight: string, stretch: string, ranges: string): string {
  return JSON.stringify([unquote(family.trim()).toLowerCase(), style || 'normal', weight || 'normal', stretch || 'normal',
    parseRanges(ranges || 'U+0-10FFFF')])
}

export const fontFaceSelection = (face: FontFace) => selectionKey(face.family, face.style, face.weight, face.stretch, face.unicodeRange)

/** Descriptors that change how a face is SELECTED or rendered, so must survive. */
const CARRIED_DESCRIPTORS = [
  'font-style',
  'font-weight',
  'font-stretch',
  'font-variant',
  'font-feature-settings',
  'font-variation-settings',
  'ascent-override',
  'descent-override',
  'line-gap-override',
  'size-adjust',
  'unicode-range',
] as const

/**
 * Faces per stylesheet, keyed by sheet identity and rule count (logo scene,
 * 2026-09-12); rule count catches readable sheets mutated via `insertRule`.
 */
interface CachedSheetFaces {
  rules: number
  faces: Promise<DeclaredFace[]>
  retryAt?: number
}

const facesBySheet = new WeakMap<CSSStyleSheet, CachedSheetFaces>()
const sheetFailures = new WeakMap<CSSStyleSheet, number>()

/** Every `@font-face` the document declares across its current stylesheets. */
export async function declaredFaces(doc: Document, onUnreadable?: (href: string) => void): Promise<DeclaredFace[]> {
  // Include `adoptedStyleSheets` for engines where `doc.styleSheets` omits them.
  const adopted = 'adoptedStyleSheets' in doc ? doc.adoptedStyleSheets : []
  const sheets = new Set<CSSStyleSheet>([
    ...Array.from(doc.styleSheets).filter((s): s is CSSStyleSheet => s instanceof CSSStyleSheet),
    ...adopted,
  ])
  const lists = await Promise.all(Array.from(sheets, (sheet) => sheetFaces(sheet, doc, onUnreadable)))
  return lists.flat()
}

// Reused SVG text must retain every face a new codepoint would select.
export async function declaredFontRanges(doc: Document): Promise<readonly Ranges[]> {
  return (await declaredFaces(doc)).map((face) => face.ranges)
}

function sheetFaces(
  sheet: CSSStyleSheet,
  doc: Document,
  onUnreadable?: (href: string) => void,
): Promise<DeclaredFace[]> {
  let rules: CSSRuleList | null = null
  try {
    rules = sheet.cssRules
  } catch {
    // Cross-origin sheet without CORS.
  }
  const count = rules ? rules.length : -1
  const cached = facesBySheet.get(sheet)
  if (cached?.rules === count && (cached.retryAt === undefined || performance.now() < cached.retryAt)) {
    return cached.faces
  }
  const entry: CachedSheetFaces = {
    rules: count,
    faces: rules
      ? readRules(rules, sheet.href ?? doc.baseURI, doc, onUnreadable)
      : fetchSheetFaces(sheet.href, doc, onUnreadable).then((fetched) => {
          if (fetched) {
            sheetFailures.delete(sheet)
            return fetched
          }
          const fails = (sheetFailures.get(sheet) ?? 0) + 1
          sheetFailures.set(sheet, fails)
          if (fails <= 3) {
            if (facesBySheet.get(sheet) === entry) facesBySheet.delete(sheet)
          } else {
            entry.retryAt = performance.now() + 5_000
          }
          return []
        }),
  }
  facesBySheet.set(sheet, entry)
  return entry.faces
}

/** Fallback CORS fetch for cross-origin `<link>` sheets whose `cssRules` throw. */
async function fetchSheetFaces(
  href: string | null,
  doc: Document,
  onUnreadable: ((href: string) => void) | undefined,
): Promise<DeclaredFace[] | null> {
  if (!href) return []
  try {
    const response = await fetch(href)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const parsed = new CSSStyleSheet()
    // `replaceSync` drops `@import` rules rather than following them.
    parsed.replaceSync(await response.text())
    return await readRules(parsed.cssRules, href, doc, onUnreadable)
  } catch {
    onUnreadable?.(href)
    return null
  }
}

/** An `@import` is the one rule that carries a `styleSheet`; happy-dom has no `CSSImportRule`. */
export function isImport(rule: CSSRule): rule is CSSImportRule {
  return 'styleSheet' in rule
}

/** What a declaration selects and carries, without the URL it points at. */
export function faceDeclaration(rule: CSSFontFaceRule, family: string): Omit<DeclaredFace, 'url'> {
  const style = rule.style
  const descriptors = CARRIED_DESCRIPTORS.map((name) => {
    const value = style.getPropertyValue(name)
    return value ? `${name}:${value};` : ''
  }).join('')
  const rangeText = style.getPropertyValue('unicode-range')
  const selection = selectionKey(family, style.getPropertyValue('font-style'), style.getPropertyValue('font-weight'),
    style.getPropertyValue('font-stretch'), rangeText)
  return { family, descriptors, ranges: rangeText ? parseRanges(rangeText) : null, selection }
}

/** The faces in one rule list, following `@import` into the sheets it loaded. */
async function readRules(
  rules: CSSRuleList,
  base: string,
  doc: Document,
  onUnreadable?: (href: string) => void,
): Promise<DeclaredFace[]> {
  const faces: DeclaredFace[] = []
  for (const rule of Array.from(rules)) {
    if (isImport(rule)) {
      if (rule.styleSheet) faces.push(...(await sheetFaces(rule.styleSheet, doc, onUnreadable)))
      continue
    }
    if (!(rule instanceof CSSFontFaceRule)) continue
    const style = rule.style
    const family = unquote(style.getPropertyValue('font-family').trim())
    const url = firstUrl(style.getPropertyValue('src'), base)
    if (!family || !url) continue
    faces.push({ ...faceDeclaration(rule, family), url })
  }
  return faces
}

export function unquote(value: string): string {
  return value.replace(/^['"]|['"]$/g, '')
}

/**
 * First fetchable `url()` in a `src` list, resolved against its stylesheet URL
 * (not the document URL); `local()` entries are skipped because they cannot be embedded.
 */
export function firstUrl(src: string, base: string): string | null {
  const match = /url\(\s*(['"]?)([^'")]+)\1\s*\)/.exec(src)
  if (!match?.[2]) return null
  try {
    return new URL(match[2], base).href
  } catch {
    return null
  }
}

/** `U+0100-02BA, U+0131, U+20??` into inclusive codepoint pairs. */
export function parseRanges(text: string): readonly (readonly [number, number])[] {
  const ranges: [number, number][] = []
  for (const part of text.split(',')) {
    const token = part.trim().replace(/^u\+/i, '')
    if (!token) continue
    const span = /^([0-9a-f]+)-([0-9a-f]+)$/i.exec(token)
    if (span?.[1] && span[2]) {
      ranges.push([parseInt(span[1], 16), parseInt(span[2], 16)])
      continue
    }
    // A `?` is a wildcard nibble: `20??` spans 2000-20FF.
    if (token.includes('?')) {
      const low = parseInt(token.replace(/\?/g, '0'), 16)
      const high = parseInt(token.replace(/\?/g, 'F'), 16)
      if (!Number.isNaN(low) && !Number.isNaN(high)) ranges.push([low, high])
      continue
    }
    const single = parseInt(token, 16)
    if (!Number.isNaN(single)) ranges.push([single, single])
  }
  return ranges
}
