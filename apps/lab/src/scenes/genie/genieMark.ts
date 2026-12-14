// Genie mark — half the visible height of a dock icon's SVG mark, in CSS px,
// which a flight measures at take-off as the size it pours into.
//
// The law: the mark is measured from its laid-out box, and an icon with no box
// yet yields null, because a flight measured then would pour into nothing.
//
// Ownership: Genie.tsx measures each flight at the press; this module reads
// the mark for it.

export function measureMarkHalf(slotEl: HTMLElement): number | null {
  const mark = slotEl.querySelector<SVGGraphicsElement>('.gen-icon-base')
  const svg = mark?.ownerSVGElement
  const viewBoxHeight = svg?.viewBox.baseVal.height ?? 0
  const markHalf =
    mark && svg && viewBoxHeight > 0
      ? (mark.getBBox().height / viewBoxHeight) * svg.clientHeight * 0.5
      : 0
  return Number.isFinite(markHalf) && markHalf > 0 ? markHalf : null
}
