// Color buttons in a snapDOM capture — the page's frame, with the picked color
// in the swatch only.
//
// In Safari, snapDOM 3.11.1 paints the picked color over the button's whole
// background, so a brass button with a blue swatch turned blue all over as soon
// as its card went to 3D (lab Controls, Playwright WebKit 27.2, 2026-12-28). It
// cannot keep the real input there: WebKit draws a color input inside an SVG
// image as a text field. In every engine, the page's rules for the swatch were
// lost as well.
//
// The law: a copy keeps the button's own box and holds the color in a swatch
// laid out as the browser lays out its own, and each page rule for the swatch
// or its wrapper applies to the copy.
//
// The swatch's layout comes from WebKit's html.css, because no script can read
// the style of a control's inner parts. iOS has its own values there.
//
// The limit: a button with the browser's own look keeps snapDOM's drawing in
// Safari, a box filled with the picked color.
//
// Ownership: this module owns how a color button is drawn in the clone. Every
// write lands on the detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { carryPartRules, type StyledControl } from './snapdomPartRules'

const PART = '::-webkit-color-swatch'
const WRAPPER_PART = `${PART}-wrapper`
const PARTS = [PART, WRAPPER_PART, '::-moz-color-swatch']
const BUTTON = 'munari-color-button'
const WRAPPER = 'munari-color-wrapper'
const SWATCH = 'munari-color-swatch'
// A tag name weighs as much as the part selector it stands for. snapDOM's reset
// of each tag comes before these rules, and the page's rules come after them.
const INHERITED = 'color:inherit;direction:inherit;font-size:inherit;visibility:inherit;writing-mode:inherit'
const drawnRules = (ios: boolean) =>
  `${WRAPPER},${SWATCH}{${INHERITED}}` +
  `${WRAPPER}{display:flex;box-sizing:border-box;width:100%;height:100%;${ios ? 'border-radius:inherit;padding:2px' : 'padding-inline:2px;padding-block:4px 5px'}}` +
  `${SWATCH}{flex:1;color-scheme:only light;border-radius:${ios ? 'inherit' : '2px'}}`

const FORCED = ['background-color', 'color', '-webkit-text-fill-color']

/** snapDOM's own Safari drawing: the picked color, forced onto the whole input. */
const isFilled = (copy: HTMLElement) => copy.style.getPropertyPriority('background-color') === 'important'

// WebKit's light and dark background for an input (WebKit 27.2).
const DEFAULT_BACKGROUNDS = ['rgb(255, 255, 255)', 'rgb(30, 30, 30)']

/** Safari drops its own look once the page sets a border or a background. */
function hasBrowserLook(source: HTMLInputElement): boolean {
  const { borderTopStyle, borderTopWidth, borderTopLeftRadius, backgroundColor, backgroundImage } = getComputedStyle(source)
  const isDefaultBorder = borderTopStyle === 'inset' && borderTopWidth === '2px' && borderTopLeftRadius === '0px'
  return isDefaultBorder && backgroundImage === 'none' && DEFAULT_BACKGROUNDS.includes(backgroundColor)
}

function drawnButton(source: HTMLInputElement, filled: HTMLElement): HTMLElement {
  const button = document.createElement(BUTTON)
  button.className = filled.className
  button.style.cssText = filled.style.cssText
  for (const property of FORCED) button.style.removeProperty(property)
  const swatch = document.createElement(SWATCH)
  swatch.style.backgroundColor = source.value
  const wrapper = document.createElement(WRAPPER)
  wrapper.append(swatch)
  button.append(wrapper)
  filled.replaceWith(button)
  return button
}

export const colorInputsPlugin: SnapdomPlugin = {
  name: 'munari-color-inputs',
  pure: true,
  afterClone(context) {
    const { nodeMap } = context
    if (!(nodeMap instanceof Map)) return
    const buttons: StyledControl[] = []
    let drawn = false
    for (const [copy, source] of [...nodeMap]) {
      const isColor = source instanceof HTMLInputElement && source.type === 'color'
      if (!isColor || !(copy instanceof HTMLElement)) continue
      let button = copy
      if (isFilled(copy) && !hasBrowserLook(source)) {
        button = drawnButton(source, copy)
        nodeMap.delete(copy)
        nodeMap.set(button, source)
        drawn = true
      }
      buttons.push({ source, copy: button })
    }
    if (drawn) context.classCSS = `${context.classCSS ?? ''}${drawnRules(CSS.supports('-webkit-touch-callout', 'none'))}`
    carryPartRules(context, buttons, 'color', (part) => {
      if (!drawn) return PARTS.includes(part) ? part : null
      if (part === WRAPPER_PART) return `>${WRAPPER}`
      return part === PART ? `>*>${SWATCH}` : null
    })
  },
}
