// Style declarations — a declaration block's properties and values as the
// CSSOM parses them, so two blocks compare by value rather than by text.
//
// Ownership: the copy follower compares an ancestor's style attribute
// before and after a change here, and the focus look compares a copy's
// focused and blurred declarations; each decides what a difference means.

let scratch: CSSStyleDeclaration | null = null

/** Each declaration in `text`, by property; an `!important` one also as `name!`. */
export function parseDeclarations(text: string): Map<string, string> {
  scratch ??= document.createElement('div').style
  scratch.cssText = text
  const values = new Map<string, string>()
  for (let i = 0; i < scratch.length; i++) {
    const name = scratch.item(i)
    values.set(name, scratch.getPropertyValue(name))
    if (scratch.getPropertyPriority(name)) values.set(`${name}!`, 'important')
  }
  return values
}
