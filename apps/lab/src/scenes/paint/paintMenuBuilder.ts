// Paint menu builder — constructs the Windows 95 dropdown menu specification.

import type { MenuSpec } from './PaintMenus'
import { CLASSIC_PALETTE, type ActiveDialog, type PaintClipboard, type PaintShape, type SelectionBuffer, type StudioSettings } from './paintTypes'

export interface PaintMenuDeps {
  readonly clearCanvas: () => void
  readonly loadDemoScene: () => void
  readonly exportPng: () => Promise<void>
  readonly undoCount: number
  readonly redoCount: number
  readonly undo: () => void
  readonly redo: () => void
  readonly selectedShape: PaintShape | null
  readonly selection: SelectionBuffer | null
  readonly cutSelected: () => void
  readonly copySelected: () => void
  readonly clipboard: PaintClipboard | null
  readonly pasteClipboard: () => void
  readonly handleLayerAction: (action: 'front' | 'up' | 'down' | 'back' | 'duplicate' | 'flatten' | 'delete') => void
  readonly showToolbox: boolean
  readonly setShowToolbox: (fn: (v: boolean) => boolean) => void
  readonly showColorBar: boolean
  readonly setShowColorBar: (fn: (v: boolean) => boolean) => void
  readonly showInspector: boolean
  readonly setShowInspector: (fn: (v: boolean) => boolean) => void
  readonly showGrid: boolean
  readonly setShowGrid: (fn: (v: boolean) => boolean) => void
  readonly zoom: number
  readonly setZoom: (z: number) => void
  readonly setActiveDialog: (d: ActiveDialog) => void
  readonly invertColors: () => void
  readonly shapesCount: number
  readonly flattenAll: () => void
  readonly fgColor: string
  readonly bgColor: string
  readonly setFgColor: (c: string) => void
  readonly setBgColor: (c: string) => void
  readonly setPalette: (p: readonly string[]) => void
  readonly studio: StudioSettings
  readonly setStudio: (fn: (s: StudioSettings) => StudioSettings) => void
}

export function buildPaintMenus(d: PaintMenuDeps): readonly MenuSpec[] {
  return [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New Blank Canvas', shortcut: 'Ctrl+N', onSelect: d.clearCanvas },
        { label: 'Load Demo Scene', onSelect: d.loadDemoScene },
        { separator: true },
        { label: 'Export PNG...', shortcut: 'Ctrl+S', onSelect: () => void d.exportPng() },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', disabled: d.undoCount === 0, onSelect: d.undo },
        { label: 'Redo', shortcut: 'Ctrl+Y', disabled: d.redoCount === 0, onSelect: d.redo },
        { separator: true },
        { label: 'Cut', shortcut: 'Ctrl+X', disabled: !d.selectedShape && !d.selection, onSelect: d.cutSelected },
        { label: 'Copy', shortcut: 'Ctrl+C', disabled: !d.selectedShape && !d.selection, onSelect: d.copySelected },
        { label: 'Paste', shortcut: 'Ctrl+V', disabled: !d.clipboard, onSelect: d.pasteClipboard },
        { separator: true },
        { label: 'Delete Selected', shortcut: 'Del', disabled: !d.selectedShape && !d.selection, onSelect: () => d.handleLayerAction('delete') },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: 'Tool Box', checked: d.showToolbox, onSelect: () => d.setShowToolbox((v) => !v) },
        { label: 'Color Box', checked: d.showColorBar, onSelect: () => d.setShowColorBar((v) => !v) },
        { label: 'Materials & Studio', checked: d.showInspector, onSelect: () => d.setShowInspector((v) => !v) },
        { label: 'Pixel Grid (4x+)', shortcut: 'Ctrl+G', checked: d.showGrid, onSelect: () => d.setShowGrid((v) => !v) },
        { separator: true },
        { label: 'Zoom 100%', checked: d.zoom === 1, onSelect: () => d.setZoom(1) },
        { label: 'Zoom 200%', checked: d.zoom === 2, onSelect: () => d.setZoom(2) },
        { label: 'Zoom 400%', checked: d.zoom === 4, onSelect: () => d.setZoom(4) },
        { label: 'Zoom 800%', checked: d.zoom === 8, onSelect: () => d.setZoom(8) },
      ],
    },
    {
      id: 'image',
      label: 'Image',
      items: [
        { label: 'Flip/Rotate...', onSelect: () => d.setActiveDialog('flip-rotate') },
        { label: 'Stretch/Skew...', onSelect: () => d.setActiveDialog('stretch-skew') },
        { label: 'Invert Colors', shortcut: 'Ctrl+I', onSelect: d.invertColors },
        { label: 'Attributes...', shortcut: 'Ctrl+E', onSelect: () => d.setActiveDialog('attributes') },
        { separator: true },
        { label: 'Flatten All Shapes', disabled: d.shapesCount === 0, onSelect: d.flattenAll },
        { label: 'Clear Image', onSelect: d.clearCanvas },
      ],
    },
    {
      id: 'colors',
      label: 'Colors',
      items: [
        { label: 'Swap FG / BG', onSelect: () => { d.setFgColor(d.bgColor); d.setBgColor(d.fgColor) } },
        { label: 'Reset 28-Color Palette', onSelect: () => d.setPalette(CLASSIC_PALETTE) },
      ],
    },
    {
      id: 'materials',
      label: 'Materials',
      items: [
        { label: 'Studio Light', checked: d.studio.lightMode === 'studio', onSelect: () => d.setStudio((s) => ({ ...s, lightMode: 'studio' })) },
        { label: 'Follow Pointer Light', checked: d.studio.lightMode === 'pointer', onSelect: () => d.setStudio((s) => ({ ...s, lightMode: 'pointer' })) },
        { label: 'Draggable Studio Lamp', checked: d.studio.lightMode === 'drag', onSelect: () => d.setStudio((s) => ({ ...s, lightMode: 'drag' })) },
        { separator: true },
        { label: 'Softbox Area Light', checked: d.studio.softbox, onSelect: () => d.setStudio((s) => ({ ...s, softbox: !s.softbox })) },
        { label: 'Reflected Window Panel', checked: d.studio.reflectedWindow, onSelect: () => d.setStudio((s) => ({ ...s, reflectedWindow: !s.reflectedWindow })) },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [{ label: 'About Munari Paint', onSelect: () => d.setActiveDialog('about') }],
    },
  ]
}
