// Paint menus — authentic Windows 95 dropdown menu bar, classic dialogs
// (Attributes, Flip & Rotate, Stretch & Skew, About), and the 3-pane status bar.

import { useEffect, useRef, useState } from 'react'
import { SurfaceCanvas, type SurfaceLighting } from '@petepetrash/munari/gpu'
import { PaintChromePanel } from './PaintChromePanel'
import {
  MAX_DOC_SIZE,
  MIN_DOC_SIZE,
  TOOL_HINTS,
  type ActiveDialog,
  type LightMode,
  type Point2D,
  type ToolId,
} from './paintTypes'

export interface MenuEntry {
  readonly label?: string
  readonly shortcut?: string
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly separator?: boolean
  readonly onSelect?: () => void
}

export interface MenuSpec {
  readonly id: string
  readonly label: string
  readonly items: readonly MenuEntry[]
}

export interface PaintMenuBarProps {
  readonly menus: readonly MenuSpec[]
}

export function PaintMenuBar({ menus }: PaintMenuBarProps) {
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    if (!openId) return
    const onDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('.mp-menubar')) return
      setOpenId(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenId(null)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openId])

  return (
    <nav className="mp-menubar" aria-label="Menu bar">
      {menus.map((menu) => {
        const isOpen = openId === menu.id
        return (
          <div key={menu.id} className="mp-menu-root">
            <button
              type="button"
              className="mp-menu-trigger"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : menu.id)}
              onPointerEnter={() => {
                if (openId && openId !== menu.id) setOpenId(menu.id)
              }}
            >
              {menu.label}
            </button>
            {isOpen && (
              <div className="mp-menu-dropdown" role="menu">
                {menu.items.map((item, idx) =>
                  item.separator ? (
                    <div key={idx} className="mp-menu-sep" />
                  ) : (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      className="mp-menu-item"
                      disabled={item.disabled}
                      onClick={(e) => {
                        const trigger = e.currentTarget.closest('.mp-menu-root')?.querySelector<HTMLElement>('.mp-menu-trigger')
                        trigger?.focus()
                        setOpenId(null)
                        item.onSelect?.()
                      }}
                    >
                      <span className="mp-menu-check">{item.checked ? '✓' : ''}</span>
                      <span className="mp-menu-label">{item.label}</span>
                      {item.shortcut && <span className="mp-menu-shortcut">{item.shortcut}</span>}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
        )
      })}
    </nav>
  )
}

export interface PaintStatusBarProps {
  readonly tool: ToolId
  readonly cursorPos: Point2D | null
  readonly dragSize: Point2D | null
  readonly zoom: number
  readonly lightMode: LightMode
}

export function PaintStatusBar({ tool, cursorPos, dragSize, zoom, lightMode }: PaintStatusBarProps) {
  return (
    <PaintChromePanel panelStyle="panel" className="mp-chrome-slot mp-chrome-slot--statusbar">
      <footer className="mp-statusbar">
        <div className="mp-status-pane mp-status-hint" data-mp-depth="sunken">{TOOL_HINTS[tool]}</div>
        <div className="mp-status-pane mp-status-small" data-mp-depth="sunken">
          {cursorPos ? `${Math.round(cursorPos.x)}, ${Math.round(cursorPos.y)}px` : ''}
        </div>
        <div className="mp-status-pane mp-status-small" data-mp-depth="sunken">
          {dragSize ? `${Math.round(dragSize.x)}×${Math.round(dragSize.y)}` : `${zoom}00% · ${lightMode}`}
        </div>
      </footer>
    </PaintChromePanel>
  )
}

const DIALOG_CHROME_CANVAS_ID = 'paint-dialog-chrome'

export interface PaintDialogsProps {
  readonly activeDialog: ActiveDialog
  readonly docWidth: number
  readonly docHeight: number
  readonly lighting: SurfaceLighting
  readonly onClose: () => void
  readonly onApplyAttributes: (w: number, h: number) => void
  readonly onApplyFlipRotate: (op: 'flip-h' | 'flip-v' | 'rot-90' | 'rot-180' | 'rot-270') => void
  readonly onApplyStretchSkew: (sx: number, sy: number, kx: number, ky: number) => void
}

export function PaintDialogs({
  activeDialog,
  docWidth,
  docHeight,
  lighting,
  onClose,
  onApplyAttributes,
  onApplyFlipRotate,
  onApplyStretchSkew,
}: PaintDialogsProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [attrW, setAttrW] = useState(docWidth)
  const [attrH, setAttrH] = useState(docHeight)
  const [flipOp, setFlipOp] = useState<'flip-h' | 'flip-v' | 'rot-90' | 'rot-180' | 'rot-270'>('flip-h')
  const [stretchX, setStretchX] = useState(100)
  const [stretchY, setStretchY] = useState(100)
  const [skewX, setSkewX] = useState(0)
  const [skewY, setSkewY] = useState(0)

  useEffect(() => {
    if (activeDialog === 'attributes') {
      setAttrW(docWidth)
      setAttrH(docHeight)
    }
  }, [activeDialog, docWidth, docHeight])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (activeDialog !== 'none' && !dlg.open) {
      dlg.showModal()
      const first = dlg.querySelector<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), button:not(:disabled)',
      )
      first?.focus()
    } else if (activeDialog === 'none' && dlg.open) {
      dlg.close()
    }
  }, [activeDialog])

  if (activeDialog === 'none') return null

  return (
    <dialog
      ref={dialogRef}
      className="mp-native-dialog"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="mp-dialog mp-dialog--reified">
        <SurfaceCanvas
          id={DIALOG_CHROME_CANVAS_ID}
          lighting={lighting}
          fov={34}
          overscan={-1}
          style={{ width: '100%', display: 'block' }}
        >
          <PaintChromePanel
            canvasId={DIALOG_CHROME_CANVAS_ID}
            panelStyle="panel"
            className={`mp-dialog-chrome-slot mp-dialog-chrome-slot--${activeDialog}`}
          >
            <div className="mp-titlebar mp-dialog-titlebar" data-mp-depth="raised">
              <span>
                {activeDialog === 'attributes' && 'Attributes'}
                {activeDialog === 'flip-rotate' && 'Flip and Rotate'}
                {activeDialog === 'stretch-skew' && 'Stretch and Skew'}
                {activeDialog === 'about' && 'About Munari Paint'}
              </span>
              <button type="button" className="mp-title-btn" data-mp-depth="raised" aria-label="Close" onClick={onClose}>×</button>
            </div>

            <div className="mp-dialog-body">
              {activeDialog === 'attributes' && (
                <>
                  <div className="mp-dialog-fields">
                    <label>Width (px): <input data-mp-depth="sunken" type="number" min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} value={attrW} onChange={(e) => setAttrW(Number(e.target.value))} /></label>
                    <label>Height (px): <input data-mp-depth="sunken" type="number" min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} value={attrH} onChange={(e) => setAttrH(Number(e.target.value))} /></label>
                  </div>
                  <div className="mp-dialog-buttons">
                    <button type="button" className="mp-btn mp-btn--accent" data-mp-depth="raised" onClick={() => {
                      onApplyAttributes(
                        Math.max(MIN_DOC_SIZE, Math.min(MAX_DOC_SIZE, Math.round(attrW))),
                        Math.max(MIN_DOC_SIZE, Math.min(MAX_DOC_SIZE, Math.round(attrH))),
                      )
                      onClose()
                    }}>OK</button>
                    <button type="button" className="mp-btn" data-mp-depth="raised" onClick={onClose}>Cancel</button>
                  </div>
                </>
              )}

              {activeDialog === 'flip-rotate' && (
                <>
                  <fieldset className="mp-fieldset" data-mp-depth="ridge">
                    <legend>Flip or rotate</legend>
                    {([
                      ['flip-h', 'Flip horizontal'],
                      ['flip-v', 'Flip vertical'],
                      ['rot-90', 'Rotate 90° clockwise'],
                      ['rot-180', 'Rotate 180°'],
                      ['rot-270', 'Rotate 270° clockwise'],
                    ] as const).map(([val, label]) => (
                      <label key={val} className="mp-radio">
                        <input type="radio" checked={flipOp === val} onChange={() => setFlipOp(val)} />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                  <div className="mp-dialog-buttons">
                    <button type="button" className="mp-btn mp-btn--accent" data-mp-depth="raised" onClick={() => {
                      onApplyFlipRotate(flipOp)
                      onClose()
                    }}>OK</button>
                    <button type="button" className="mp-btn" data-mp-depth="raised" onClick={onClose}>Cancel</button>
                  </div>
                </>
              )}

              {activeDialog === 'stretch-skew' && (
                <>
                  <div className="mp-dialog-fields">
                    <label>Stretch H (%): <input data-mp-depth="sunken" type="number" min={10} max={400} value={stretchX} onChange={(e) => setStretchX(Number(e.target.value))} /></label>
                    <label>Stretch V (%): <input data-mp-depth="sunken" type="number" min={10} max={400} value={stretchY} onChange={(e) => setStretchY(Number(e.target.value))} /></label>
                    <label>Skew H (°): <input data-mp-depth="sunken" type="number" min={-60} max={60} value={skewX} onChange={(e) => setSkewX(Number(e.target.value))} /></label>
                    <label>Skew V (°): <input data-mp-depth="sunken" type="number" min={-60} max={60} value={skewY} onChange={(e) => setSkewY(Number(e.target.value))} /></label>
                  </div>
                  <div className="mp-dialog-buttons">
                    <button type="button" className="mp-btn mp-btn--accent" data-mp-depth="raised" onClick={() => {
                      onApplyStretchSkew(stretchX, stretchY, skewX, skewY)
                      onClose()
                    }}>OK</button>
                    <button type="button" className="mp-btn" data-mp-depth="raised" onClick={onClose}>Cancel</button>
                  </div>
                </>
              )}

              {activeDialog === 'about' && (
                <>
                  <p style={{ margin: '0 0 8px', fontWeight: 700 }}>Munari Paint — Simulator Edition</p>
                  <p style={{ margin: '0 0 12px', fontSize: 12, lineHeight: 1.45 }}>
                    A faithful Windows 95 MS Paint simulator powered by <code>@petepetrash/munari/gpu</code>.
                    Paint crisp pixels on the canvas below while every shape renders with real PBR materials,
                    3D sculpted bevels, refractive glass, and directional GPU shadows above.
                  </p>
                  <div className="mp-dialog-buttons">
                    <button type="button" className="mp-btn mp-btn--accent" data-mp-depth="raised" onClick={onClose}>OK</button>
                  </div>
                </>
              )}
            </div>
          </PaintChromePanel>
        </SurfaceCanvas>
      </div>
    </dialog>
  )
}
