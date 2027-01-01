// Plume letters law — which text leaves from pictures of single letters, which
// letters the sheet of pictures holds, and where a letter's picture goes.
//
// The law: one picture of a letter serves every place the letter stands, as
// long as its shape does not depend on the letters beside it. Text where it can
// depend on them, such as Arabic, releases from a copy of the whole text
// instead. A picture carries the type it was made in, so a letter never leaves
// from a picture made before the type changed.
//
// The fault, 2026-12-31: the whole text was copied again after every key. With
// snapDOM each copy stopped the page for 9 to 51 ms on an iPhone 16 Pro, and 9
// of the 11 late frames in five seconds of typing held one. A letter on the line
// being typed also waited up to half a second, because every key moves a
// centred line and the copy showed it in its old place.
//
// Ownership: this module decides only. plumeLetters.tsx draws the sheet,
// plumeParticles.tsx releases from it, and plumeNodes.ts owns how grains move.

import { MAX_TEXTURE_EDGE } from '@petepetrash/munari/advanced'
import { inkRect, type InkBox, type Rect } from './plumePoolLaw'
import type { PlumeTuning } from './plumeTuning'

/** The letters most text is made of, copied before anyone types one. */
const COMMON_LETTERS: readonly string[] = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?;:\'’“”()-']

// A copy finds the place of every letter on the sheet, so the sheet stops here
// even where the texture has room for more.
const SHEET_LIMIT = 160
// Wider than a phone's text, so that the common letters take few lines and a new
// letter seldom starts one. At 3 device px per px it is 3,840 texels.
const SHEET_WIDTH = 1280
// A letter's cell in plume.css: most letters, and the space beside each. A wider
// letter stretches its own cell.
const CELL_EM = 1.9
const LINE_GAP_EM = 0.5
const SHEET_PADDING = 64

interface SheetRoom {
  readonly width: number
  readonly letters: number
}

/**
 * The sheet's width in CSS px, and how many cells fit in it at the page's own
 * sharpness. A capture longer than the texture limit is drawn less sharp, and
 * its letters would blur as they leave.
 */
export function sheetRoom(fontSize: number, lineHeight: number, pixelRatio: number): SheetRoom {
  const edge = Math.floor(MAX_TEXTURE_EDGE / pixelRatio)
  const width = Math.min(SHEET_WIDTH, edge)
  const columns = Math.floor((width - SHEET_PADDING) / Math.round(CELL_EM * fontSize))
  const rows = Math.floor((edge - SHEET_PADDING) / (Math.round(lineHeight * fontSize) + Math.round(LINE_GAP_EM * fontSize)))
  return { width, letters: Math.min(SHEET_LIMIT, columns * rows) }
}

// Scripts that draw a letter the same beside any other. Kerning moves the next
// letter, and the page's own layout says where that one stands.
const SHAPED_ALONE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]*$/u
// Chrome trims a fullwidth mark beside another one, which moves its ink in its
// box. The Arabic tatweel has the Common script and joins its neighbours. The
// fraction slash makes the digits beside it small.
const SHAPED_BY_NEIGHBOUR = /[\u{640}\u{2044}\u{3000}-\u{303f}\u{ff00}-\u{ffef}]/u

/** Whether each letter of `value` can leave from a picture of that letter alone. */
export function releasesByLetter(value: string, tuning: PlumeTuning): boolean {
  // Browsers join letters into ligatures only where the letter spacing is zero.
  const mayJoin = tuning.letterSpacing === 0
  return tuning.releaseUnit === 'character' && !mayJoin && SHAPED_ALONE.test(value) && !SHAPED_BY_NEIGHBOUR.test(value)
}

/** The name of a letter's box in the sheet. `edition` names the type it was drawn in. */
export const letterName = (edition: string, text: string) => `${edition} ${text}`

/**
 * The sheet's letters once `texts` are on the page. Letters keep their order,
 * so a letter the sheet already has changes nothing and costs no copy. Null
 * when the page has more different letters than the sheet has room for.
 */
export function lettersWith(letters: readonly string[], texts: readonly string[], common: boolean, room: number): readonly string[] | null {
  const onPage = [...new Set(texts)]
  if (onPage.length > room) return null
  for (const wanted of common ? [[...onPage, ...COMMON_LETTERS], onPage] : [onPage]) {
    const all = [...new Set([...letters, ...wanted])]
    if (all.length > room) continue
    return all.length === letters.length ? letters : all
  }
  return onPage
}

export interface PlacedLetter {
  /** The letter's ink in the sheet, in CSS px; null when none of it is inside the page's box. */
  readonly rect: Rect | null
  /** How far from the centre of the page's box the letter stands, less how far it stands from the sheet's. */
  readonly shift: { readonly x: number; readonly y: number }
}

/** Takes a letter's ink from its box in the sheet to `place`, its box on the page. */
export function placeLetter(
  box: InkBox,
  sheet: { readonly width: number; readonly height: number },
  place: Rect,
  page: { readonly width: number; readonly height: number },
  pad: number,
): PlacedLetter {
  const shift = {
    x: place.x - page.width / 2 - (box.x - sheet.width / 2),
    y: place.y - page.height / 2 - (box.y - sheet.height / 2),
  }
  const inkLeft = box.ink?.left ?? -pad / 2
  const inkRight = box.ink?.right ?? box.width + pad / 2
  // Letter spacing, at most 0.12 em, may lie half on each side of the ink.
  const ink = inkRect({ ...box, x: box.x + inkLeft, width: inkRight - inkLeft }, undefined, undefined, sheet, pad / 2)
  if (!ink) return { rect: null, shift }
  const pageLeft = box.x - place.x
  const pageTop = box.y - place.y
  const left = Math.max(ink.x, pageLeft)
  const top = Math.max(ink.y, pageTop)
  const width = Math.min(ink.x + ink.width, pageLeft + page.width) - left
  const height = Math.min(ink.y + ink.height, pageTop + page.height) - top
  return { rect: width > 0 && height > 0 ? { x: left, y: top, width, height } : null, shift }
}
