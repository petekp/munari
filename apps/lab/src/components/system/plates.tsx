// Site plates — the demo thumbnail, the stage caption, the ruler and the demo
// bar over system.css and bar.css. A plate is a numbered image with its name and one
// line; the numbers follow the catalog's order.

import { useEffect, useId, useRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { classes, pointerAttrs, type PointerState } from './pointerState'

/** The system's one ornament: a 1px ink line with minor and major ticks. */
export function Ruler({ className }: { readonly className?: string }) {
  return <div className={classes('m-ruler', className)} />
}

interface PlateProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly image: string
  readonly number: string
  readonly title: string
  readonly headline: string
  /** The plate whose demo is on the stage. */
  readonly selected?: boolean
  readonly pointerState?: PointerState
}

export function Plate({ image, number, title, headline, selected = false, pointerState, className, ...rest }: PlateProps) {
  return (
    <button type="button" className={classes('m-plate', className)} aria-pressed={selected} {...pointerAttrs(pointerState)} {...rest}>
      <img className="m-plate-image" src={image} alt="" />
      <span className="m-plate-meta"><span className="m-plate-number m-readout">{number}</span><span className="m-plate-title">{title}</span></span>
      <span className="m-plate-headline">{headline}</span>
    </button>
  )
}

/** The line under a stage: the demo's name and what to try, then a link,
 * then the ruler that closes the stage. */
export function StageCaption({ title, action, children }: { readonly title: string; readonly action?: ReactNode; readonly children: ReactNode }) {
  return (
    <>
      <div className="m-stage-caption"><p><b>{title}.</b> {children}</p>{action}</div>
      <Ruler />
    </>
  )
}

interface BarProps {
  /** Sits at the left, such as the wordmark linking home. */
  readonly lead?: ReactNode
  readonly title: ReactNode
  /** h1 where the bar names the page, as above a demo. */
  readonly titleTag?: 'h1' | 'b'
  readonly instruction?: ReactNode
  /** Sits at the right: the position, Previous, Next and Source. */
  readonly links: ReactNode
  readonly linksLabel?: string
  /**
   * Stays in the first row on a phone, beside a Details button. Given these,
   * a phone shows the bar as one row with the instruction under it, and the
   * links open from Details as a sheet under the bar.
   */
  readonly compactControls?: ReactNode
  readonly className?: string
}

export function Bar({ lead, title, titleTag: Title = 'b', instruction, links, linksLabel = 'Demos', compactControls, className }: BarProps) {
  const sheetId = useId()
  const compact = compactControls !== undefined
  const details = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLElement>(null)
  useEffect(() => {
    const button = details.current
    const links = sheet.current
    if (!button || !links) return
    // Past phone width bar.css hides Details and sets the links back in the
    // bar, but an open sheet stays in the top layer over them.
    const observer = new ResizeObserver(() => {
      const detailsHidden = button.getClientRects().length === 0
      if (detailsHidden && links.matches(':popover-open')) links.hidePopover()
    })
    observer.observe(button)
    // Light dismiss only sees pointers in this document. A tap on the demo
    // below lands in its iframe, which takes focus from this window instead.
    const closeOnLeave = () => { if (links.matches(':popover-open')) links.hidePopover() }
    window.addEventListener('blur', closeOnLeave)
    return () => {
      observer.disconnect()
      window.removeEventListener('blur', closeOnLeave)
    }
  }, [compact])
  return (
    <header className={classes('m-bar', compact && 'm-bar--compact', className)}>
      {lead}
      <div className="m-bar-demo"><Title className="m-bar-title">{title}</Title>{instruction && <span>{instruction}</span>}</div>
      {compact && (
        <div className="m-bar-compact">
          {compactControls}
          <button ref={details} type="button" className="m-textbutton m-bar-details" popoverTarget={sheetId}>Details</button>
        </div>
      )}
      {compact
        ? <nav ref={sheet} className="m-bar-links" aria-label={linksLabel} id={sheetId} popover="auto" onClick={closeSheetOnLink}>{links}</nav>
        : <nav className="m-bar-links" aria-label={linksLabel}>{links}</nav>}
    </header>
  )
}

// A link chosen in the sheet replaces the demo or opens a tab, so the sheet
// closes with it. Buttons keep it open: "Copy agent prompt" says "Copied"
// there, and its dialog lives inside the sheet and would vanish with it.
function closeSheetOnLink(event: MouseEvent<HTMLElement>) {
  const sheet = event.currentTarget
  const chosenLink = event.target instanceof Element && event.target.closest('a') !== null
  if (chosenLink && sheet.matches(':popover-open')) sheet.hidePopover()
}
