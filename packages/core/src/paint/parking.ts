// Parking — where a capture's subtree waits while it is drawn: the host in
// the body, and the frame inside it that pads the box.
//
// The law: the box stands where an unpadded host would stand. The host grows
// by the pad on each side and its margin draws it back by the same amount,
// and its transform origin sits at the box's corner, so whatever places or
// turns the host places and turns the box. The fault: a root's outline and
// outer shadow paint outside its box, where neither engine drew them, so a
// Surface lost them at a handoff (decisions.md #90).
//
// Ownership: the capture body (domTextureSource.ts) owns the store and says
// how wide the pad is; this module only lays the DOM out.

/**
 * Marks every engine's parked host, so a page-wide capture can leave it out.
 *
 * The parked node sits fixed in `document.body`, holding a
 * live copy of a Surface's DOM. A `useElementCapture` of `document.body`
 * would otherwise copy it into its own snapshot — the Surface's content
 * appearing a second time, stacked at the corner of the page. The native
 * engine parks a `<canvas>`, which element capture already refuses on its
 * own; an engine that parks a plain container needs the marker to be
 * refused for the same reason.
 */
export const PARKED_HOST_ATTRIBUTE = 'data-munari-parked'

/**
 * Park `element` in a frame inside `host`, and `host` in the body: fixed at
 * the viewport origin, behind the page. `hidden` is the one declaration an
 * engine chooses for keeping the host unseen — a canvas must use
 * `visibility:hidden` and a container holding live DOM `opacity:0` (see
 * `DomTextureSource.setHostPainted`).
 *
 * The host is `pointer-events: none` so real hit testing never wanders into
 * the parked subtree, but that value inherits and the forwarder's own hit
 * test reads the computed one. Left alone, every element in every Surface
 * would read as clear glass and nothing would ever be hittable — so the
 * element re-roots the cascade, and the same for `visibility`.
 *
 * The frame fills the host, so a root sized in percent lays out against the
 * box, and the root's margins stay inside the frame.
 *
 * `lay` sizes the host for a box of `width`×`height` CSS px with `x`, `y`
 * CSS px of pad. It writes only when one of them moved: a style write that
 * repeats a value still invalidates style on the parked subtree.
 */
export function parkFrame(element: HTMLElement, host: HTMLElement, hidden: 'opacity:0' | 'visibility:hidden') {
  const frame = document.createElement('div')
  frame.style.cssText = 'display:flow-root;box-sizing:border-box;height:100%;visibility:visible'
  element.style.visibility = 'visible'
  element.style.pointerEvents = 'auto'
  host.style.cssText = `position:fixed;left:0;top:0;z-index:-1;pointer-events:none;${hidden}`
  host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
  frame.append(element)
  host.append(frame)
  document.body.append(host)
  let laid = ''
  const lay = (width: number, height: number, x: number, y: number) => {
    const key = `${width} ${height} ${x} ${y}`
    if (key === laid) return
    laid = key
    const style = host.style
    style.width = `${width + 2 * x}px`
    style.height = `${height + 2 * y}px`
    style.margin = `${-y}px 0 0 ${-x}px`
    style.transformOrigin = `${x}px ${y}px`
    frame.style.padding = `${y}px ${x}px`
  }
  return { frame, lay }
}

/**
 * Whether a real pointer can land in a parked element. `parkFrame` re-roots it
 * at `auto` for the forwarder's hit test, but `z-index: -1` keeps the host
 * behind the page only in the root stacking context, and a binding docks the
 * host beside its slot, which can sit in an overlay above the page. On
 * 2026-12-07 (Chrome 159, native) a click on the distortion-wave page during a
 * page-wide wave landed in the wave's parked copy. A parked element whose
 * content takes no input has no forwarder to serve, so it rests at `none`.
 * A descendant whose own CSS says `pointer-events: auto` stays hittable.
 */
export function setParkedHittable(element: HTMLElement, hittable: boolean) {
  element.style.pointerEvents = hittable ? 'auto' : 'none'
}
