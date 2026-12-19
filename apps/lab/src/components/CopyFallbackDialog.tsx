// Copy fallback dialog — the tweak panel's values, shown for copying by hand
// when the clipboard refuses Copy.
//
// The law: the fallback opens as a modal dialog in the top layer, so the
// panel behind it keeps its layout and takes no input until Done or Escape
// closes the dialog, and focus then returns to Copy values. The fault this
// replaces, dated 2026-12-18: the box of values sat under Reset and Copy, and
// in a panel as tall as the window it lifted both buttons 152 px (Plume, m2,
// 1280x900).
//
// Ownership: tweakPanel.tsx decides when the values need showing and clears
// them on close; its stylesheet styles the dialog.

import { useEffect, useRef } from 'react'

export function CopyFallbackDialog({ values, label, idPrefix, onClose }: {
  readonly values: string
  readonly label: string
  readonly idPrefix: string
  readonly onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = `${idPrefix}-copy-fallback-title`

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="tweak-panel-copy-fallback"
      aria-labelledby={titleId}
      onClose={onClose}
      // React bubbles the dialog's keys to the panel's Escape handler, which
      // would close the panel, though the dialog draws in the top layer.
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
    >
      <p id={titleId}>Clipboard access is unavailable here. Copy manually:</p>
      <textarea readOnly value={values} aria-label={label} onFocus={(event) => event.currentTarget.select()} />
      <form method="dialog" className="tweak-panel-actions">
        <button type="submit">Done</button>
      </form>
    </dialog>
  )
}
