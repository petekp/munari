// Copied names — the `id`, `name`, `for` and `form` values a copy drops, kept
// where only the page's stylesheets can read them.
//
// The law: a copy drops these values so that it cannot act on the live page
// (domSnapshot.ts), and keeps each one in `data-munari-id`, `-name`, `-for`
// or `-form`. While a Surface holds content with such a value, the page's rules
// that name it also match the kept value (copiedNameRules.ts), so the copy is
// styled as the original is. Content without any does nothing here and loads
// nothing.
//
// The fault, 2026-12-23: `#card button` and `input[name="city"]` stopped
// applying to every copy. On gate:handoff-fidelity's id-styled form the lift
// showed 413,003 px that differ from the page and the landing 260,896 px, and
// the line below the form moved 102 px (m2, Chrome 159, DPR 2).
//
// Ownership: this module owns which values are kept. copiedNameHold.ts decides
// when the page's rules are extended to them, and copiedNameRules.ts extends them.

const COPIED_NAMES = ['id', 'name', 'for', 'form'] as const

/**
 * A copy's radio joins the live group of the same name and unchecks the live
 * one when inserted; an open `details` copy closes or closes the live one in
 * an exclusive accordion; a control inside a live form submits its name and
 * value with it; an `a` name earlier in the document takes the live one's
 * fragment link, and a `map` name its `usemap` images; and a `form`, `img`,
 * `iframe`, `embed` or `object` name adds a document named property beside
 * the live element's (HTML, "named access on the Document object"). An empty
 * name joins nothing.
 */
const NAMED = ':is(a,map,button,details,embed,fieldset,form,iframe,img,input,object,output,select,textarea)[name]'
const MAY_HOLD_NAME = `[id],[for],[form],${NAMED}`

/** The element's own method: a form's control can be named getAttribute. */
const valueOf = (element: Element, name: string) => Element.prototype.getAttribute.call(element, name)

/** Whether a copy of `element` drops its `name` (`detachCopy`). */
export const nameReachesPage = (element: Element): boolean => valueOf(element, 'name') !== null && element.matches(NAMED)

/** Keeps the values `detachCopy` is about to drop from `target`. */
export function keepCopiedNames(target: Element): void {
  for (const name of COPIED_NAMES) {
    const value = valueOf(target, name)
    if (value && (name !== 'name' || nameReachesPage(target))) target.setAttribute(`data-munari-${name}`, value)
  }
}

/** The values `live` holds that a copy of it drops. */
export const namesIn = (live: Element): string[] =>
  [live, ...live.querySelectorAll(MAY_HOLD_NAME)].flatMap((element) => COPIED_NAMES.flatMap((name) => valueOf(element, name) || []))
