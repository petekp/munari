// Selection colors — the default fill behind selected text.
// Chrome on macOS paints the platform color on the page and CSS Highlight
// in a readable canvas. Light SelectedItem followed the system preference
// even on a dark page. Keep the correction off the page (decision #91).

import { withPrivateElement } from './fieldText'

// A custom color can resolve to the same light RGB as a preset. Use
// the preset's dark variant in that case (decision #91).
function darkChannels(item: string) {
  switch (item) {
    case 'rgb(246, 196, 197)': return '139, 87, 89'
    case 'rgb(255, 238, 190)': return '139, 122, 63'
    case 'rgb(223, 197, 224)': return '112, 87, 113'
    case 'rgb(224, 224, 224)':
    case 'rgb(255, 255, 255)': return '255, 255, 255'
  }
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(item)?.slice(1).map(Number)
  if (channels?.every(value => value >= 179 && value <= 255)) return channels.map(value => value - 116).join(', ')
}

function systemColors(view: Window, scheme: string) {
  const probe = view.document.createElement('div')
  probe.style.cssText = `display:none;color-scheme:${scheme};background-color:Highlight;color:HighlightText`
  return withPrivateElement(probe, () => {
    const { backgroundColor, color } = view.getComputedStyle(probe)
    let dark: string | undefined
    const fixedHighlight = backgroundColor === 'rgba(179, 215, 255, 0.8)' || backgroundColor === 'rgba(63, 99, 139, 0.8)'
    if (fixedHighlight && !view.matchMedia('(forced-colors: active)').matches) {
      probe.style.colorScheme = 'light'
      probe.style.color = 'SelectedItem'
      const rgb = darkChannels(view.getComputedStyle(probe).color)
      if (rgb) dark = `rgba(${rgb}, 0.8)`
    }
    return { backgroundColor: dark ?? backgroundColor, color, dark }
  })
}

/** Read the selection paint for one capture, resolving each color scheme once. */
export function createSelectionColorReader(view: Window) {
  const systems = new Map<string, ReturnType<typeof systemColors>>()
  return (element: Element) => {
    const style = view.getComputedStyle(element)
    const selected = view.getComputedStyle(element, '::selection')
    const background = selected.backgroundColor
    const recolors = selected.color !== '' && selected.color !== style.color
    const text = recolors ? selected.color : null
    if (background && background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)' && background !== style.backgroundColor) {
      return { background, text }
    }
    const scheme = style.colorScheme
    const system = systems.get(scheme) ?? systemColors(view, scheme)
    systems.set(scheme, system)
    const opaque = system.backgroundColor.startsWith('rgb(')
    return { background: system.backgroundColor, text: text ?? (opaque ? system.color : null) }
  }
}

export function syncCanvasSelection(frame: HTMLElement, canvas: HTMLCanvasElement, start: Node | null) {
  const view = frame.ownerDocument.defaultView
  const target = start instanceof Element ? start : start?.parentElement
  let fill: string | undefined
  // The frame inherits from the canvas. Read there so a rule from outside
  // the capture wins even while the frame carries our previous fill.
  if (view && target && view.getComputedStyle(canvas, '::selection').backgroundColor === 'rgba(0, 0, 0, 0)') {
    fill = systemColors(view, view.getComputedStyle(target).colorScheme).dark
  }
  const attribute = 'data-munari-selection'
  if (!fill) frame.removeAttribute(attribute)
  else if (frame.getAttribute(attribute) !== fill) frame.setAttribute(attribute, fill)
}
