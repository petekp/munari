// Text placement — the caret a relayed press puts in text, and the selection its
// drag, its repeats and Shift make.
//
// The law: a press selects what the same press on the page selects, in the
// browser it runs in. Two presses take a word, three a line or a paragraph, and
// a drag after them grows by whole words or paragraphs around the first.
//
// Ownership: forwardEvents.ts reports presses, through pressCode.ts, which loads
// this module. textPoint.ts finds the position under the pointer.
//
// The relay's own functions come in as arguments. Importing them would move the
// relay into a chunk of its own, and every page would load about 800 B more
// (gzip, 2026-12-22).

import { holdPrivateRoot } from '../paint/fieldText'
import { isTextField, type TextField } from '../paint/textCaret'
import { isSelectable, userSelectOf } from '../paint/userSelect'
import { generatedBoxAt, isEmptyOverText, placeInEmpty } from './coveredText'
import type { RelayedPress } from './pointerMirror'
import { blockAround, fieldOffsetAt, textPointIn, type TextPoint } from './textPoint'

/** What a press on text hands over with its down. */
export interface PressedPage {
  readonly root: HTMLElement
  /** What the press left focused. */
  readonly focused: Element | null
  readonly relay: typeof import('./relay').relay
  readonly deepestElementAt: typeof import('./forwardEvents').deepestElementAt
}

/** A press that placed a caret, until its release. */
interface HeldText {
  /** Selects from what the press took to the client point. */
  readonly extend: (x: number, y: number) => void
  readonly end: () => void
}

interface TextPress extends PressedPage {
  readonly target: Element
  /** How many presses in a row this is. */
  readonly count: number
  readonly shift: boolean
  readonly touch: boolean
  readonly x: number
  readonly y: number
}

type Place = readonly [node: Node, offset: number]
type Span<T> = readonly [start: T, end: T]

/** Where a press or a drag lands in a document. */
interface Spot {
  readonly place: Place
  /** What hears that a selection starts here. */
  readonly startsOn: Node
  /** The text a repeated press takes its line from, and its word when `takesWord`. */
  readonly text: TextPoint | null
  readonly takesWord: boolean
}

/** Pressing these does something else on the page. */
const OWN_PRESS = 'button, select, summary, input, textarea, [draggable="true"]'

/** Pressing one of these outside editable text leaves the selection as it is. */
const isPictureOrLink = (target: Element) =>
  // The content itself can lie in a canvas, so only the target is asked.
  target.matches('img, canvas, video') || target.closest(isFirefox() ? 'a[href], svg' : 'a[href]') !== null

let directional: boolean | null = null

/**
 * Whether every selection has a direction, as on Windows and Linux and in
 * Firefox. On macOS, Chrome and Safari give one made with the mouse none, and a
 * shift-press then moves its nearer end.
 */
function selectionsHaveDirection(): boolean {
  if (directional === null) {
    const probe = document.createElement('input')
    probe.value = 'ab'
    probe.setSelectionRange(0, 1, 'none')
    directional = probe.selectionDirection !== 'none'
  }
  return directional
}

/** On macOS a drag above a text's lines goes to its start, and one below them to its end. Elsewhere it keeps to the pointer's x. */
const pastLinesIsEnd = () => navigator.platform.startsWith('Mac')

const isFirefox = () => CSS.supports('-moz-orient', 'inline')
const isSafari = () => CSS.supports('font', '-apple-system-body')

/** Firefox leaves the line break out of a triple press. The others take it. */
const takesLineBreak = () => !isFirefox()

/** The word, space or mark at `index`. Past the end of a line it is the last one on it. */
function wordAround(text: string, index: number): Span<number> {
  if (!('Segmenter' in Intl) || text === '') return [index, index]
  const isPastLine = index >= text.length || text[index] === '\n'
  const word = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text).containing(isPastLine && index > 0 ? index - 1 : index)
  return word ? [word.index, word.index + word.segment.length] : [index, index]
}

function lineAround(text: string, index: number): Span<number> {
  const lineBreak = text.indexOf('\n', index)
  const start = text.slice(0, index).lastIndexOf('\n') + 1
  if (lineBreak < 0) return [start, text.length]
  return [start, takesLineBreak() ? lineBreak + 1 : lineBreak]
}

function pressField(field: TextField, { count, shift, x, y }: TextPress): Omit<HeldText, 'end'> | null {
  const { selectionStart, selectionEnd } = field
  // Number and email fields keep their selection to themselves.
  if (selectionStart === null || selectionEnd === null) return null
  const hasDirection = selectionsHaveDirection()
  const offsetAt = (clientX: number, clientY: number) => fieldOffsetAt(field, clientX, clientY, pastLinesIsEnd())
  const unitAt = (offset: number): Span<number> => {
    if (count === 1) return [offset, offset]
    if (field.type === 'password') return [0, field.value.length]
    return count === 2 ? wordAround(field.value, offset) : lineAround(field.value, offset)
  }
  const pressed = offsetAt(x, y)
  let kept = unitAt(pressed)
  const select = (start: number, end: number, direction: 'forward' | 'backward') => field.setSelectionRange(start, end, hasDirection ? direction : 'none')
  const extendTo = (offset: number) => {
    const [start, end] = unitAt(offset)
    if (offset < kept[0]) select(start, kept[1], 'backward')
    else select(kept[0], Math.max(end, kept[1]), 'forward')
  }
  if (shift) {
    const isNearerStart = Math.abs(pressed - selectionStart) < Math.abs(pressed - selectionEnd)
    const movesStart = hasDirection ? field.selectionDirection === 'backward' : isNearerStart
    const anchor = movesStart ? selectionEnd : selectionStart
    kept = [anchor, anchor]
    extendTo(pressed)
  } else select(...kept, 'forward')
  return { extend: (clientX, clientY) => extendTo(offsetAt(clientX, clientY)) }
}

function isBefore([node, offset]: Place, [otherNode, otherOffset]: Place): boolean {
  const other = document.createRange()
  other.setStart(otherNode, otherOffset)
  return other.comparePoint(node, offset) < 0
}

function lengthBetween(one: Place, other: Place): number {
  const [start, end] = isBefore(one, other) ? [one, other] : [other, one]
  const range = document.createRange()
  range.setStart(...start)
  range.setEnd(...end)
  return range.toString().length
}

/** The text nodes that run on from `node` in its block, up to a line break or another block on either side. */
function runAround(node: Text, block: Element): readonly Text[] {
  const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let run: Text[] = []
  while (nodes.nextNode()) {
    const { currentNode } = nodes
    if (currentNode instanceof Text) {
      if (blockAround(currentNode) === block) run.push(currentNode)
    } else if (currentNode instanceof HTMLBRElement || (currentNode instanceof Element && blockAround(currentNode) === currentNode)) {
      if (run.includes(node)) return run
      run = []
    }
  }
  return run
}

/** The first text after `node` under `limit` that is laid out and can be selected. */
function textAfter(node: Node, limit: Element): Text | null {
  const texts = document.createTreeWalker(limit, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  texts.currentNode = node
  while (texts.nextNode()) {
    const { currentNode: next } = texts
    if (!(next instanceof Text) || !next.parentElement) continue
    range.selectNodeContents(next)
    if (range.getClientRects().length > 0 && isSelectable(next.parentElement)) return next
  }
  return null
}

function wordPlaces(run: readonly Text[], { node, offset }: TextPoint): Span<Place> {
  let length = 0
  const placed = run.map((text) => {
    const start = length
    length += text.data.length
    return { text, start }
  })
  const pressed = placed.find(({ text }) => text === node) ?? { text: node, start: 0 }
  const [from, to] = wordAround(run.map(({ data }) => data).join(''), pressed.start + offset)
  const first = placed.filter(({ start }) => start <= from).at(-1) ?? pressed
  const last = placed.find(({ text, start }) => start + text.data.length >= to) ?? pressed
  return [[first.text, from - first.start], [last.text, to - last.start]]
}

function paragraphPlaces(run: readonly Text[], block: Element, limit: Element): Span<Place> | null {
  const [first] = run
  const last = run.at(-1)
  if (!first || !last) return null
  if (!takesLineBreak()) return [[block, 0], [block, block.childNodes.length]]
  const next = textAfter(last, limit)
  const nextBlock = next && blockAround(next)
  if (!next || !nextBlock) return [[first, 0], [last, last.length]]
  return [[first, 0], nextBlock === block ? [next, 0] : [nextBlock, 0]]
}

const editorAround = (element: Element) => element.closest('[contenteditable]:not([contenteditable="false"])')

/**
 * The place a press on `element`'s own `::before` or `::after` takes: beside its
 * text. Firefox takes none.
 */
function besideText(element: Element, box: '::before' | '::after'): Spot | null {
  if (isFirefox()) return null
  const isAtEnd = box === '::after' && !isSafari()
  let node = textAfter(element, element)
  for (let next = node; isAtEnd && next; next = textAfter(next, element)) node = next
  const text = node && { node, offset: isAtEnd ? node.length : 0 }
  const inward = (parent: Node) => (isAtEnd ? parent.lastChild : parent.firstChild)
  let edge = inward(element)
  for (let next = edge; next; next = inward(next)) edge = next
  const isBesideText = text !== null && text.node === edge
  return {
    place: isBesideText ? [text.node, text.offset] : [element, isAtEnd ? element.childNodes.length : 0],
    startsOn: element,
    text,
    takesWord: isBesideText && !isAtEnd,
  }
}

/** The outermost element around `node` that is only ever selected whole. */
function selectedWhole(node: Node): Element | null {
  let whole: Element | null = null
  for (let element = node instanceof Element ? node : node.parentElement; element; element = element.parentElement) {
    const own = userSelectOf(element)
    if (own === 'all') whole = element
    else if (own !== 'auto') break
  }
  return whole
}

function pressDocument({ root, relay, deepestElementAt, target, count, shift, x, y }: TextPress): Omit<HeldText, 'end'> | null {
  const selection = document.getSelection()
  if (!selection) return null
  const limit = editorAround(target) ?? root
  const spotIn = (from: Element, clientX: number, clientY: number): Spot | null => {
    const box = generatedBoxAt(from, clientX, clientY)
    if (box && isSelectable(from)) return besideText(from, box)
    for (let scope: Element | null = from; scope; scope = scope === limit ? null : scope.parentElement) {
      const text = textPointIn(scope, clientX, clientY, pastLinesIsEnd())
      if (text) return { place: [text.node, text.offset], startsOn: text.node, text, takesWord: true }
      if (isEmptyOverText(scope) && isSelectable(scope)) {
        const [node, offset] = placeInEmpty(scope, clientX, clientY)
        const beside = node instanceof Text ? { node, offset } : null
        return { place: [node, offset], startsOn: scope, text: beside, takesWord: beside !== null }
      }
    }
    return null
  }
  const pressed = spotIn(target, x, y)
  // The page puts a caret beside content with no text, which clears what was selected elsewhere.
  if (!pressed && !root.contains(selection.anchorNode)) selection.removeAllRanges()
  if (!pressed || !relay(pressed.startsOn, new Event('selectstart', { bubbles: true, cancelable: true }))) return null
  const unitAt = ({ place, text, takesWord }: Spot): Span<Place> => {
    const block = text && blockAround(text.node)
    if (count === 1 || !block || (count === 2 && !takesWord)) return [place, place]
    const run = runAround(text.node, block)
    return (count === 2 ? wordPlaces(run, text) : paragraphPlaces(run, block, limit)) ?? [place, place]
  }
  const select = (base: Place, extent: Place) => selection.setBaseAndExtent(...base, ...extent)
  const whole = selectedWhole(pressed.place[0])
  if (whole) {
    selection.selectAllChildren(whole)
    return null
  }

  // A Range follows its text when an app changes it during the press.
  const kept = document.createRange()
  const keep = ([start, end]: Span<Place>) => {
    kept.setStart(...start)
    kept.setEnd(...end)
  }
  const extendTo = (spot: Spot) => {
    const [start, end] = unitAt(spot)
    const keptStart: Place = [kept.startContainer, kept.startOffset]
    const keptEnd: Place = [kept.endContainer, kept.endOffset]
    if (isBefore(spot.place, keptStart)) select(keptEnd, start)
    else select(keptStart, isBefore(end, keptEnd) ? keptEnd : end)
  }
  const { anchorNode, anchorOffset } = selection
  if (shift && anchorNode && root.contains(anchorNode)) {
    const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0)
    const at = pressed.place
    const [start, end]: Span<Place> = [[startContainer, startOffset], [endContainer, endOffset]]
    const farther = lengthBetween(at, start) < lengthBetween(at, end) ? end : start
    const anchor: Place = selectionsHaveDirection() ? [anchorNode, anchorOffset] : farther
    keep([anchor, anchor])
    extendTo(pressed)
  } else {
    const taken = unitAt(pressed)
    keep(taken)
    select(...taken)
  }

  return {
    extend: (clientX, clientY) => {
      const { left, right, top, bottom } = limit.getBoundingClientRect()
      const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low + 1), high - 1)
      const under = deepestElementAt(root, within(clientX, left, right), within(clientY, top, bottom))
      const spot = spotIn(under && limit.contains(under) ? under : limit, clientX, clientY)
      if (spot) extendTo(spot)
    },
  }
}

/** Places the caret where the press landed. Returns null when a drag of it selects nothing. */
function placeText(press: TextPress): HeldText | null {
  const { target } = press
  const field = target.closest('input, textarea')
  if (field?.matches(':disabled')) {
    document.getSelection()?.removeAllRanges()
    return null
  }
  const isEditable = target instanceof HTMLElement && target.isContentEditable
  const hasOwnPress = target.closest(OWN_PRESS) !== null || (!isEditable && isPictureOrLink(target))
  if (!isTextField(field) && (hasOwnPress || !isSelectable(target))) return null
  // Held here, a drag neither adds the private root to the page nor removes it.
  const release = holdPrivateRoot(document)
  // A second tap takes a word only where the text can be edited.
  const count = press.touch && !isEditable ? 1 : press.count
  let held: Omit<HeldText, 'end'> | null = null
  try {
    held = isTextField(field) ? pressField(field, press) : pressDocument({ ...press, count })
    return held && { ...held, end: release }
  } finally {
    if (!held) release()
  }
}

let held: { readonly press: RelayedPress; readonly text: HeldText } | null = null

function endHeld() {
  const text = held?.text
  held = null
  text?.end()
}

function follow(kind: 'down' | 'move' | 'end', press: RelayedPress, { clientX: x = 0, clientY: y = 0, shiftKey: shift = false }: PointerEventInit = {}, page?: PressedPage) {
  if (kind === 'end') {
    if (held?.press === press) endHeld()
  } else if (kind === 'move') {
    if (held?.press === press) held.text.extend(x, y)
  } else if (page) {
    endHeld()
    const isCurrent = press.target.isConnected && page.focused === document.activeElement
    const text = isCurrent ? placeText({ ...page, target: press.target, touch: press.touch, count: press.count, shift, x, y }) : null
    if (text) held = { press, text }
  }
}

/**
 * Follows a primary press through its down, its moves and its end. Only the
 * down needs `page`. An error ends the hold and is reported, so the relay still
 * sends the press's click and clears the press.
 */
export function followPress(...call: Parameters<typeof follow>) {
  try {
    follow(...call)
  } catch (cause) {
    endHeld()
    globalThis.reportError(cause)
  }
}
