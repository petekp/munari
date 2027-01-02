import { usePaintDocOps } from './usePaintDocOps'
// Munari Paint — simulator-level Windows 95 MS Paint powered by
// `@petepetrash/munari/gpu`, where every drawn shape wears real PBR materials,
// sculpted 3D bevels, refractive glass, and directional cast shadows over a
// crisp live pixel canvas (?scene=paint).
//
// The law: pixels live in the retained 2D canvas and shapes live in plain
// serializable state so unified undo/redo, copy/cut/paste, flattening, and PNG
// export all operate deterministically. Zero Three.js or TypeGPU runtime code.
//
// Ownership: `PaintStage.tsx` owns WebGPU rendering and pointer gestures;
// `PaintToolbox.tsx`, `PaintColorBar.tsx`, `PaintInspector.tsx`, and
// `PaintMenus.tsx` own chrome; this module wires document state and shortcuts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PaintWorkspace } from './PaintWorkspace'
import type { PaintStageHandle } from './PaintStage'
import { buildPaintMenus } from './paintMenuBuilder'
import { reorderShapes, usePaintKeyboard } from './paintDocOps'
import { usePaintLightRig } from './paintLightRig'
import { getMaterialEntry } from './paintMaterials'
import { flattenShapeToCanvas } from './paintRaster'
import { createStarterShapes, paintStarterBackdrop } from './paintStarter'
import {
  CLASSIC_PALETTE,
  DEFAULT_DOC_HEIGHT,
  DEFAULT_DOC_WIDTH,
  DEFAULT_STUDIO,
  MAX_HISTORY,
  type ActiveDialog,
  type BrushHeadId,
  type HistorySnapshot,
  type MaterialPresetId,
  type PaintClipboard,
  type PaintShape,
  type Point2D,
  type SelectionBuffer,
  type ShapeFillMode,
  type ShapeKind,
  type ShapeProfile,
  type StudioSettings,
  type TextDraft,
  type ToolId,
} from './paintTypes'
import './paint.css'

let shapeCounter = 1
function nextShapeId(): string {
  shapeCounter += 1
  return `shape-${shapeCounter}`
}

export function PaintApp() {
  const appRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<PaintStageHandle | null>(null)
  const initializedRef = useRef(false)

  const [docWidth, setDocWidth] = useState(DEFAULT_DOC_WIDTH)
  const [docHeight, setDocHeight] = useState(DEFAULT_DOC_HEIGHT)
  const [zoom, setZoom] = useState(1)
  const [showGrid, setShowGrid] = useState(true)
  const [showInspector, setShowInspector] = useState(true)
  const [showToolbox, setShowToolbox] = useState(true)
  const [showColorBar, setShowColorBar] = useState(true)

  const [tool, setTool] = useState<ToolId>('select')
  const [activeShapeKind, setActiveShapeKind] = useState<ShapeKind>('rounded-rect')
  const [brushHead, setBrushHead] = useState<BrushHeadId>('round-md')
  const [eraserSize, setEraserSize] = useState(12)
  const [airbrushSize, setAirbrushSize] = useState(16)
  const [lineWidth, setLineWidth] = useState(2)
  const [fillMode, setFillMode] = useState<ShapeFillMode>('solid')
  const [transparentSelection, setTransparentSelection] = useState(false)
  const [drawOnShapes, setDrawOnShapes] = useState(true)

  const [palette, setPalette] = useState<readonly string[]>(CLASSIC_PALETTE)
  const [fgColor, setFgColor] = useState('#b81d24')
  const [bgColor, setBgColor] = useState('#ffffff')

  const [activeMaterial, setActiveMaterial] = useState<MaterialPresetId>('lacquer-gloss')
  const [activeProfile, setActiveProfile] = useState<ShapeProfile>('pillow')
  const [activeElevation, setActiveElevation] = useState(22)
  const [activeThickness, setActiveThickness] = useState(20)
  const [activeShadowOpacity, setActiveShadowOpacity] = useState(0.32)
  const [activeShadowBlur, setActiveShadowBlur] = useState(14)
  const [activeEdgeLight, setActiveEdgeLight] = useState(true)
  const [activeHoverTilt, setActiveHoverTilt] = useState(true)

  const [shapes, setShapes] = useState<readonly PaintShape[]>([])
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null)
  const [hoveredShapeId, setHoveredShapeId] = useState<string | null>(null)
  const [selection, setSelection] = useState<SelectionBuffer | null>(null)
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)
  const [clipboard, setClipboard] = useState<PaintClipboard | null>(null)
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>('none')

  const [studio, setStudio] = useState<StudioSettings>(DEFAULT_STUDIO)
  const [cursorPos, setCursorPos] = useState<Point2D | null>(null)
  const [dragSize, setDragSize] = useState<Point2D | null>(null)

  const [undoStack, setUndoStack] = useState<readonly HistorySnapshot[]>([])
  const [redoStack, setRedoStack] = useState<readonly HistorySnapshot[]>([])

  const { lighting, studioLight } = usePaintLightRig(appRef, studio)

  const moveLamp = useCallback(
    (nx: number, ny: number) => {
      setStudio((cur) => ({ ...cur, lampX: nx, lampY: ny }))
      const canvas = stageRef.current?.getCanvas()
      const rect = canvas?.getBoundingClientRect()
      if (rect && rect.width > 0 && rect.height > 0) {
        studioLight.set({ x: rect.left + nx * rect.width, y: rect.top + ny * rect.height, z: studio.lampZ })
      }
    },
    [studioLight, studio.lampZ],
  )

  // Initialize starter color-study canvas & sculpted Munari material shapes once.
  const loadDemoScene = useCallback(() => {
    const c = stageRef.current?.getCanvas()
    if (!c) return
    c.width = DEFAULT_DOC_WIDTH
    c.height = DEFAULT_DOC_HEIGHT
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    paintStarterBackdrop(ctx, DEFAULT_DOC_WIDTH, DEFAULT_DOC_HEIGHT)
    setDocWidth(DEFAULT_DOC_WIDTH)
    setDocHeight(DEFAULT_DOC_HEIGHT)
    const starter = createStarterShapes()
    setShapes(starter)
    setSelectedShapeId(starter[0]?.id ?? null)
    setSelection(null)
    setTextDraft(null)
    setUndoStack([])
    setRedoStack([])
    setZoom(1)
    stageRef.current?.clearAllShapeInks()
    stageRef.current?.syncRaster()
  }, [])

  useEffect(() => {
    if (initializedRef.current) return
    initializedRef.current = true
    loadDemoScene()
  }, [loadDemoScene])

  const captureSnapshot = useCallback((): HistorySnapshot | null => {
    const img = stageRef.current?.getImageData()
    if (!img) return null
    return {
      width: img.width,
      height: img.height,
      pixels: new Uint8ClampedArray(img.data),
      shapes,
      shapeInks: stageRef.current?.snapshotShapeInks() ?? [],
      selectedShapeId,
    }
  }, [shapes, selectedShapeId])

  const commitSnapshot = useCallback(() => {
    const snap = captureSnapshot()
    if (!snap) return
    setUndoStack((cur) => [...cur.slice(-(MAX_HISTORY - 1)), snap])
    setRedoStack([])
  }, [captureSnapshot])

  const undo = useCallback(() => {
    if (undoStack.length === 0) return
    const current = captureSnapshot()
    const prev = undoStack[undoStack.length - 1]!
    setUndoStack((cur) => cur.slice(0, -1))
    if (current) setRedoStack((cur) => [...cur, current])
    setDocWidth(prev.width)
    setDocHeight(prev.height)
    setShapes(prev.shapes)
    setSelectedShapeId(prev.selectedShapeId)
    setSelection(null)
    stageRef.current?.restoreShapeInks(prev.shapeInks)
    stageRef.current?.putImageData(prev.width, prev.height, prev.pixels)
  }, [undoStack, captureSnapshot])

  const redo = useCallback(() => {
    if (redoStack.length === 0) return
    const current = captureSnapshot()
    const next = redoStack[redoStack.length - 1]!
    setRedoStack((cur) => cur.slice(0, -1))
    if (current) setUndoStack((cur) => [...cur, current])
    setDocWidth(next.width)
    setDocHeight(next.height)
    setShapes(next.shapes)
    setSelectedShapeId(next.selectedShapeId)
    setSelection(null)
    stageRef.current?.restoreShapeInks(next.shapeInks)
    stageRef.current?.putImageData(next.width, next.height, next.pixels)
  }, [redoStack, captureSnapshot])

  const createDraftShape = useCallback(
    (x: number, y: number, w: number, h: number, kind: ShapeKind, polygonPoints?: readonly Point2D[]): PaintShape => ({
      id: nextShapeId(),
      kind,
      x,
      y,
      width: Math.max(12, w),
      height: Math.max(12, h),
      rotation: 0,
      color: fgColor,
      rimColor: bgColor,
      strokeWidth: lineWidth,
      fillMode,
      material: activeMaterial,
      profile: activeProfile,
      elevation: activeElevation,
      thickness: activeThickness,
      shadowOpacity: activeShadowOpacity,
      shadowBlur: activeShadowBlur,
      edgeLight: activeEdgeLight,
      hoverTilt: activeHoverTilt,
      polygonPoints,
    }),
    [
      fgColor,
      bgColor,
      lineWidth,
      fillMode,
      activeMaterial,
      activeProfile,
      activeElevation,
      activeThickness,
      activeShadowOpacity,
      activeShadowBlur,
      activeEdgeLight,
      activeHoverTilt,
    ],
  )

  const addShape = useCallback((shape: PaintShape) => {
    setShapes((cur) => [...cur, shape])
    setSelectedShapeId(shape.id)
  }, [])

  const updateShape = useCallback(
    (id: string, patch: Partial<PaintShape>, recordHistory = false) => {
      if (recordHistory) commitSnapshot()
      setShapes((cur) => cur.map((s) => (s.id === id ? { ...s, ...patch } : s)))
    },
    [commitSnapshot],
  )

  const selectedShape = shapes.find((s) => s.id === selectedShapeId) ?? null

  const selectMaterial = useCallback(
    (id: MaterialPresetId) => {
      const entry = getMaterialEntry(id)
      setActiveMaterial(id)
      setActiveProfile(entry.defaultProfile)
      setFgColor(entry.defaultColor)
      if (selectedShapeId) {
        updateShape(selectedShapeId, {
          material: id,
          profile: entry.defaultProfile,
          color: entry.defaultColor,
        }, true)
      }
    },
    [selectedShapeId, updateShape],
  )

  const selectProfile = useCallback(
    (profile: ShapeProfile) => {
      setActiveProfile(profile)
      if (selectedShapeId) updateShape(selectedShapeId, { profile }, true)
    },
    [selectedShapeId, updateShape],
  )

  const changeShapeParam = useCallback(
    (patch: Partial<PaintShape>) => {
      if (patch.elevation !== undefined) setActiveElevation(patch.elevation)
      if (patch.thickness !== undefined) setActiveThickness(patch.thickness)
      if (patch.shadowOpacity !== undefined) setActiveShadowOpacity(patch.shadowOpacity)
      if (patch.shadowBlur !== undefined) setActiveShadowBlur(patch.shadowBlur)
      if (patch.edgeLight !== undefined) setActiveEdgeLight(patch.edgeLight)
      if (patch.hoverTilt !== undefined) setActiveHoverTilt(patch.hoverTilt)
      if (selectedShapeId) updateShape(selectedShapeId, patch, false)
    },
    [selectedShapeId, updateShape],
  )

  const pickFg = useCallback(
    (hex: string) => {
      setFgColor(hex)
      if (selectedShapeId) updateShape(selectedShapeId, { color: hex }, true)
    },
    [selectedShapeId, updateShape],
  )

  const pickBg = useCallback(
    (hex: string) => {
      setBgColor(hex)
      if (selectedShapeId) updateShape(selectedShapeId, { rimColor: hex }, true)
    },
    [selectedShapeId, updateShape],
  )

  const handleLayerAction = useCallback(
    (action: 'front' | 'up' | 'down' | 'back' | 'duplicate' | 'flatten' | 'delete') => {
      if (!selectedShape) return
      commitSnapshot()
      if (action === 'delete') {
        stageRef.current?.clearShapeInk(selectedShape.id)
        setShapes((cur) => cur.filter((s) => s.id !== selectedShape.id))
        setSelectedShapeId(null)
        return
      }
      if (action === 'duplicate') {
        const dup: PaintShape = { ...selectedShape, id: nextShapeId(), x: selectedShape.x + 20, y: selectedShape.y + 20 }
        stageRef.current?.cloneShapeInk(selectedShape.id, dup.id)
        setShapes((cur) => [...cur, dup])
        setSelectedShapeId(dup.id)
        return
      }
      if (action === 'flatten') {
        const c = stageRef.current?.getCanvas()
        const ctx = c?.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          flattenShapeToCanvas(ctx, selectedShape, stageRef.current?.getShapeInkCanvas(selectedShape.id))
          stageRef.current?.syncRaster()
        }
        stageRef.current?.clearShapeInk(selectedShape.id)
        setShapes((cur) => cur.filter((s) => s.id !== selectedShape.id))
        setSelectedShapeId(null)
        return
      }
      setShapes((cur) => reorderShapes(cur, selectedShape.id, action))
    },
    [selectedShape, commitSnapshot],
  )

  const {
    flattenAll, clearCanvas, resizeDoc, applyFlipRotate, applyStretchSkew,
    invertColors, commitTextToPixels, commitTextToPlaque, copySelected, cutSelected, pasteClipboard,
  } = usePaintDocOps({
    stageRef, bgColor, fgColor, docWidth, activeMaterial, shapes, selectedShape, selection, clipboard,
    commitSnapshot, addShape, createDraftShape, handleLayerAction, nextShapeId,
    setDocWidth, setDocHeight, setShapes, setSelectedShapeId, setSelection, setTextDraft, setClipboard, setTool,
  })

  const exportPng = useCallback(async () => {
    const url = await stageRef.current?.exportPng()
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = 'munari-paint.png'
    a.click()
  }, [])

  usePaintKeyboard({
    undo, redo, copySelected, cutSelected, pasteClipboard, exportPng,
    toggleGrid: () => setShowGrid((g) => !g),
    invertColors,
    openAttributes: () => setActiveDialog('attributes'),
    selectedShapeId,
    hasSelection: Boolean(selection),
    deleteSelected: () => handleLayerAction('delete'),
    clearSelection: () => setSelection(null),
    clearTransient: () => {
      setSelectedShapeId(null)
      setTextDraft(null)
      setSelection(null)
      setActiveDialog('none')
    },
    dismissDialog: () => setActiveDialog('none'),
    nudgeShape: (dx, dy) => setShapes((cur) => cur.map((s) => (s.id === selectedShapeId ? { ...s, x: s.x + dx, y: s.y + dy } : s))),
    suspended: activeDialog !== 'none',
  })

  // Restore focus to the element active before opening a modal dialog.
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const prevDialogRef = useRef<ActiveDialog>('none')
  useEffect(() => {
    const prev = prevDialogRef.current
    prevDialogRef.current = activeDialog
    if (prev === 'none' && activeDialog !== 'none') {
      prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    } else if (prev !== 'none' && activeDialog === 'none') {
      prevFocusRef.current?.focus()
      prevFocusRef.current = null
    }
  }, [activeDialog])

  const menus = useMemo(() => buildPaintMenus({
    clearCanvas, loadDemoScene, exportPng,
    undoCount: undoStack.length, redoCount: redoStack.length, undo, redo,
    selectedShape, selection, cutSelected, copySelected, clipboard, pasteClipboard,
    handleLayerAction, showToolbox, setShowToolbox, showColorBar, setShowColorBar,
    showInspector, setShowInspector, showGrid, setShowGrid, zoom, setZoom,
    setActiveDialog, invertColors, shapesCount: shapes.length, flattenAll,
    fgColor, bgColor, setFgColor, setBgColor, setPalette, studio, setStudio,
  }), [
    clearCanvas, loadDemoScene, exportPng, undoStack.length, redoStack.length, undo, redo,
    selectedShape, selection, cutSelected, copySelected, clipboard, pasteClipboard,
    handleLayerAction, showToolbox, showColorBar, showInspector, showGrid, zoom,
    invertColors, shapes.length, flattenAll, fgColor, bgColor, studio,
  ])
  const handleZoomStep = useCallback((delta: number) => {
    const levels = [1, 2, 4, 6, 8]
    setZoom((cur) => {
      const idx = levels.indexOf(cur)
      const next = Math.max(0, Math.min(levels.length - 1, (idx < 0 ? 0 : idx) + delta))
      return levels[next]!
    })
  }, [])

  return (
    <PaintWorkspace
      appRef={appRef}
      stageRef={stageRef}
      lighting={lighting}
      menus={menus}
      undoCount={undoStack.length}
      redoCount={redoStack.length}
      undo={undo}
      redo={redo}
      exportPng={exportPng}
      showToolbox={showToolbox}
      showInspector={showInspector}
      showColorBar={showColorBar}
      tool={tool}
      onSelectTool={setTool}
      brushHead={brushHead}
      onSelectBrush={setBrushHead}
      eraserSize={eraserSize}
      onSelectEraser={setEraserSize}
      airbrushSize={airbrushSize}
      onSelectAirbrush={setAirbrushSize}
      lineWidth={lineWidth}
      onSelectLineWidth={setLineWidth}
      zoom={zoom}
      onSelectZoom={setZoom}
      transparentSelection={transparentSelection}
      onSetTransparentSelection={setTransparentSelection}
      fillMode={fillMode}
      onSelectFillMode={setFillMode}
      activeShapeKind={activeShapeKind}
      onSelectShapeKind={setActiveShapeKind}
      docWidth={docWidth}
      docHeight={docHeight}
      showGrid={showGrid}
      studio={studio}
      onMoveLamp={moveLamp}
      drawOnShapes={drawOnShapes}
      fgColor={fgColor}
      bgColor={bgColor}
      shapes={shapes}
      selectedShape={selectedShape}
      selectedShapeId={selectedShapeId}
      hoveredShapeId={hoveredShapeId}
      selection={selection}
      textDraft={textDraft}
      createDraftShape={createDraftShape}
      onCommitSnapshot={commitSnapshot}
      onAddShape={addShape}
      onUpdateShape={updateShape}
      onSelectShape={setSelectedShapeId}
      onHoverShape={setHoveredShapeId}
      onSetSelection={setSelection}
      onSetTextDraft={setTextDraft}
      onCommitTextToPixels={commitTextToPixels}
      onCommitTextToPlaque={commitTextToPlaque}
      onPickFg={pickFg}
      onPickBg={pickBg}
      onSwapColors={() => {
        setFgColor(bgColor)
        setBgColor(fgColor)
      }}
      onEditSwatch={(idx, hex) => {
        setPalette((cur) => cur.map((c, i) => (i === idx ? hex : c)))
        pickFg(hex)
      }}
      onPickShapeStyle={(shape) => {
        setFgColor(shape.color)
        setBgColor(shape.rimColor)
        setActiveMaterial(shape.material)
        setActiveProfile(shape.profile)
        setActiveElevation(shape.elevation)
        setActiveThickness(shape.thickness)
      }}
      onZoomStep={handleZoomStep}
      onResizeDoc={resizeDoc}
      onCursorInfo={(pos, size) => {
        setCursorPos(pos)
        setDragSize(size)
      }}
      activeMaterial={activeMaterial}
      activeProfile={activeProfile}
      activeElevation={activeElevation}
      activeThickness={activeThickness}
      activeShadowOpacity={activeShadowOpacity}
      activeShadowBlur={activeShadowBlur}
      activeEdgeLight={activeEdgeLight}
      activeHoverTilt={activeHoverTilt}
      onSelectMaterial={selectMaterial}
      onSelectProfile={selectProfile}
      onSetDrawOnShapes={setDrawOnShapes}
      onWipeSelectedInk={() => {
        if (!selectedShapeId) return
        commitSnapshot()
        stageRef.current?.clearShapeInk(selectedShapeId)
      }}
      onChangeShapeParam={changeShapeParam}
      onChangeStudio={(patch) => setStudio((cur) => ({ ...cur, ...patch }))}
      onLayerAction={handleLayerAction}
      onFlattenAll={flattenAll}
      onLoadDemo={loadDemoScene}
      palette={palette}
      cursorPos={cursorPos}
      dragSize={dragSize}
      activeDialog={activeDialog}
      onCloseDialog={() => setActiveDialog('none')}
      onApplyFlipRotate={applyFlipRotate}
      onApplyStretchSkew={applyStretchSkew}
    />
  )
}
