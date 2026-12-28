// Geometric hit testing for a point outside the viewport. Only the browser
// knows paint order. Without its stack, try later siblings first and check
// the clipping ancestors of each candidate before accepting it.

export function geometricHit(root: Element, x: number, y: number): Element | null {
  function walk(node: Element): Element | null {
    if (node.hasAttribute('inert')) return null
    for (let child = node.lastElementChild; child; child = child.previousElementSibling) {
      const hit = walk(child)
      if (hit) return hit
    }

    const r = node.getBoundingClientRect()
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null
    const style = getComputedStyle(node)
    const hidden = style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
    if (hidden || style.pointerEvents === 'none') return null
    return clippedByAncestor(root, node, style, x, y) ? null : node
  }
  return walk(root)
}

function clippedByAncestor(root: Element, node: Element, style: CSSStyleDeclaration, x: number, y: number) {
  while (node !== root) {
    // An out-of-flow box escapes overflow between it and its containing block.
    const positioned = style.position === 'absolute' || style.position === 'fixed'
    const parent = positioned && node instanceof HTMLElement ? node.offsetParent : node.parentElement
    if (!parent || (positioned && !root.contains(parent))) break
    node = parent
    style = getComputedStyle(node)
    if (clipsPoint(node, style, x, y)) return true
  }
  return false
}

function clipsPoint(node: Element, style: CSSStyleDeclaration, x: number, y: number) {
  if (style.display === 'contents' || style.display === 'inline') return false
  if (style.display === 'none' || style.contentVisibility === 'hidden') return true
  const paint = /\b(paint|strict|content)\b/.test(style.contain) || style.contentVisibility === 'auto'
  let { overflowX, overflowY } = style
  if (!overflowX || !overflowY) {
    const [horizontal = '', vertical = horizontal] = style.overflow.split(' ')
    overflowX ||= horizontal
    overflowY ||= vertical
  }
  const clips = (value: string) => paint || (value !== '' && value !== 'visible')
  const clipX = clips(overflowX)
  const clipY = clips(overflowY)
  if (!clipX && !clipY) return false
  const r = node.getBoundingClientRect()

  function clipped(axis: 'x' | 'y', overflow: string) {
    const horizontal = axis === 'x'
    const position = horizontal ? x - r.left : y - r.top
    const extent = horizontal ? r.width : r.height
    const canExpand = overflow === 'clip' || (paint && (!overflow || overflow === 'visible'))
    const margin = canExpand ? parseFloat(style.getPropertyValue('overflow-clip-margin')) || 0 : 0

    // Client bounds exclude borders and scrollbars. Convert to layout pixels
    // first because the parked host can be scaled by an ancestor.
    const size = node instanceof HTMLElement ? (horizontal ? node.offsetWidth : node.offsetHeight) : 0
    if (!size) return position < -margin || position >= extent + margin
    const start = horizontal ? node.clientLeft : node.clientTop
    const length = horizontal ? node.clientWidth : node.clientHeight
    const local = position * size / extent - start
    return local < -margin || local >= length + margin
  }

  return (clipX && clipped('x', overflowX)) || (clipY && clipped('y', overflowY))
}
