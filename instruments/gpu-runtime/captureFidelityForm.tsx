// Capture fidelity form — the page both capture fidelity fixtures hold: a
// form whose field has a focus ring, with a note line whose height the URL
// sets, so the form can be a fractional number of device pixels tall. With
// `ink=outline` the form paints an outline 4 px outside its border box, so
// its capture is padded and the scene draws the pad (decisions.md #97). With
// `region=1` the note sits in a focusable scroll region, and with `editable=1`
// an editable block follows it: the two kinds of element a copy must leave
// reachable but not focusable (decisions.md #125).

import type { ReactNode } from 'react'

const params = new URLSearchParams(location.search)
const noteLineHeight = params.get('note') ?? 'normal'
const ringSelector = params.get('ring') ?? 'input:is(:focus-visible, [data-focus-visible])'
const focusableRegion = params.get('region') === '1'
const editableBlock = params.get('editable') === '1'
const outsetOutline = params.get('ink') === 'outline' ? '.fidelity-form { outline: 2px solid #2563eb; outline-offset: 2px; }' : ''

export const fidelityCss = `
  .fidelity-form { width: 320px; padding: 14px 16px; box-sizing: border-box; background: #fff; color: #111; border: 1px solid #d4d4d4; font: 15px sans-serif; }
  .fidelity-form label { display: block; margin-bottom: 6px; }
  /* Keep the note out of the focused caret's overlap layer (platform.md #42). */
  .fidelity-form input { isolation: isolate; display: block; width: 100%; box-sizing: border-box; height: 32px; padding: 0 8px; border: 1px solid #8a8a8a; border-radius: 0; font: inherit; background: #fff; color: #111; outline: none; caret-color: transparent; }
  .fidelity-form p { margin: 8px 0 0; font-size: 13px; line-height: var(--note, ${noteLineHeight}); color: #444; }
  ${ringSelector} { outline: 2px solid #000; outline-offset: 1px; }
  ${outsetOutline}
`

export function FidelityForm({ children }: { readonly children?: ReactNode }) {
  return (
    <div className="fidelity-form" id="form">
      <label htmlFor="email">Email address</label>
      <input id="email" type="email" autoComplete="off" defaultValue="" />
      {focusableRegion
        ? <div tabIndex={0}><p>We send one letter a month, and nothing else.</p></div>
        : <p>We send one letter a month, and nothing else.</p>}
      {editableBlock && <div contentEditable suppressContentEditableWarning>Notes</div>}
      {children}
    </div>
  )
}
