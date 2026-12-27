// Safe sides — how far a notch covers a page at its left and right, in CSS px,
// for a demo that sizes something in JavaScript. app.css owns the insets, and a
// rule that can read them there should. They change only when the phone turns,
// which resizes the page, so a caller reads them where it measures the page.

export interface SafeSides {
  readonly left: number
  readonly right: number
}

export function safeSides(): SafeSides {
  const style = getComputedStyle(document.documentElement)
  const px = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0
  return { left: px('--safe-left'), right: px('--safe-right') }
}
