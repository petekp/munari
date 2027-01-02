// Paint color bar — authentic Windows 95 overlapping FG/BG color well beside
// the 2×14 28-color palette. Left-click picks foreground (and tints selected
// shape body); right-click picks background (and sets selected shape rim);
// double-click opens a native color picker to edit that palette slot.

import { useRef } from 'react'
import { PaintChromePanel } from './PaintChromePanel'

export interface PaintColorBarProps {
  readonly palette: readonly string[]
  readonly fgColor: string
  readonly bgColor: string
  readonly onPickFg: (hex: string) => void
  readonly onPickBg: (hex: string) => void
  readonly onSwap: () => void
  readonly onEditSwatch: (index: number, hex: string) => void
}

export function PaintColorBar({
  palette,
  fgColor,
  bgColor,
  onPickFg,
  onPickBg,
  onSwap,
  onEditSwatch,
}: PaintColorBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const editIndexRef = useRef<number | null>(null)

  const openEditor = (index: number, hex: string) => {
    editIndexRef.current = index
    const el = inputRef.current
    if (!el) return
    el.value = hex
    el.click()
  }

  return (
    <PaintChromePanel panelStyle="enamel" className="mp-chrome-slot mp-chrome-slot--colorbar">
      <div className="mp-colorbar" role="toolbar" aria-label="Color Palette">
        <button
          type="button"
          className="mp-fgbg-well"
          data-mp-depth="sunken"
          title="Click to swap Foreground and Background colors"
          onClick={onSwap}
        >
          <span className="mp-swatch-bg" data-mp-depth="raised" style={{ background: bgColor }} />
          <span className="mp-swatch-fg" data-mp-depth="floating" style={{ background: fgColor }} />
        </button>

        <div className="mp-palette-grid">
          {palette.map((hex, index) => (
            <button
              key={index}
              type="button"
              className="mp-palette-swatch"
              data-mp-depth="swatch"
              style={{ background: hex }}
              title={`${hex} (Left: FG · Right: BG · Double-click: Edit)`}
              onClick={() => onPickFg(hex)}
              onContextMenu={(e) => {
                e.preventDefault()
                onPickBg(hex)
              }}
              onDoubleClick={() => openEditor(index, hex)}
            />
          ))}
        </div>

        <input
          ref={inputRef}
          type="color"
          className="mp-hidden-color-input"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => {
            const idx = editIndexRef.current
            if (idx !== null) onEditSwatch(idx, e.target.value)
          }}
        />
      </div>
    </PaintChromePanel>
  )
}
