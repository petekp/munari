// Capture fidelity form — the page both capture fidelity fixtures hold: a
// form whose field has a focus ring, with a note line whose height the URL
// sets, so the form can be a fractional number of device pixels tall.

const params = new URLSearchParams(location.search)
const noteLineHeight = params.get('note') ?? 'normal'
const ringSelector = params.get('ring') ?? 'input:is(:focus-visible, [data-focus-visible])'

export const fidelityCss = `
  .fidelity-form { width: 320px; padding: 14px 16px; box-sizing: border-box; background: #fff; color: #111; border: 1px solid #d4d4d4; font: 15px sans-serif; }
  .fidelity-form label { display: block; margin-bottom: 6px; }
  .fidelity-form input { display: block; width: 100%; box-sizing: border-box; height: 32px; padding: 0 8px; border: 1px solid #8a8a8a; border-radius: 0; font: inherit; background: #fff; color: #111; outline: none; caret-color: transparent; }
  .fidelity-form p { margin: 8px 0 0; font-size: 13px; line-height: var(--note, ${noteLineHeight}); color: #444; }
  ${ringSelector} { outline: 2px solid #000; outline-offset: 1px; }
`

export function FidelityForm() {
  return (
    <div className="fidelity-form" id="form">
      <label htmlFor="email">Email address</label>
      <input id="email" type="email" autoComplete="off" defaultValue="" />
      <p>We send one letter a month, and nothing else.</p>
    </div>
  )
}
