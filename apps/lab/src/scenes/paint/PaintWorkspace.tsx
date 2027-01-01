// Paint workspace — renders the framed Windows 95 shell, chrome panels,
// inner painting stage, inspector, color bar, status bar, and dialogs.

import type { RefObject } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import type { SurfaceLighting } from '@petepetrash/munari/gpu'
import { CHROME_PREWARM_SURFACES, PAINT_CHROME_CANVAS_ID, PaintChromePanel } from './PaintChromePanel'
import { PaintColorBar } from './PaintColorBar'
import { PaintInspector } from './PaintInspector'
import { PaintDialogs, PaintMenuBar, PaintStatusBar, type MenuSpec } from './PaintMenus'
import type { PaintStageHandle } from './PaintStage'
import { PaintStage } from './PaintStage'
import { PaintToolbox } from './PaintToolbox'
import {
  CLASSIC_PALETTE,
  type ActiveDialog,
  type BrushHeadId,
  type MaterialPresetId,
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

export interface PaintWorkspaceProps {
  readonly appRef: RefObject<HTMLDivElement | null>
  readonly stageRef: RefObject<PaintStageHandle | null>
  readonly lighting: SurfaceLighting
  readonly menus: readonly MenuSpec[]
  readonly undoCount: number
  readonly redoCount: number
  readonly undo: () => void
  readonly redo: () => void
  readonly exportPng: () => Promise<void>
  readonly showToolbox: boolean
  readonly showInspector: boolean
  readonly showColorBar: boolean
  readonly tool: ToolId
  readonly onSelectTool: (t: ToolId) => void
  readonly brushHead: BrushHeadId
  readonly onSelectBrush: (b: BrushHeadId) => void
  readonly eraserSize: number
  readonly onSelectEraser: (s: number) => void
  readonly airbrushSize: number
  readonly onSelectAirbrush: (s: number) => void
  readonly lineWidth: number
  readonly onSelectLineWidth: (w: number) => void
  readonly zoom: number
  readonly onSelectZoom: (z: number) => void
  readonly transparentSelection: boolean
  readonly onSetTransparentSelection: (t: boolean) => void
  readonly fillMode: ShapeFillMode
  readonly onSelectFillMode: (m: ShapeFillMode) => void
  readonly activeShapeKind: ShapeKind
  readonly onSelectShapeKind: (k: ShapeKind) => void
  readonly docWidth: number
  readonly docHeight: number
  readonly showGrid: boolean
  readonly studio: StudioSettings
  readonly onMoveLamp: (nx: number, ny: number) => void
  readonly drawOnShapes: boolean
  readonly fgColor: string
  readonly bgColor: string
  readonly shapes: readonly PaintShape[]
  readonly selectedShape: PaintShape | null
  readonly selectedShapeId: string | null
  readonly hoveredShapeId: string | null
  readonly selection: SelectionBuffer | null
  readonly textDraft: TextDraft | null
  readonly createDraftShape: (x: number, y: number, w: number, h: number, kind: ShapeKind, polygonPoints?: readonly Point2D[]) => PaintShape
  readonly onCommitSnapshot: () => void
  readonly onAddShape: (shape: PaintShape) => void
  readonly onUpdateShape: (id: string, patch: Partial<PaintShape>, recordHistory?: boolean) => void
  readonly onSelectShape: (id: string | null) => void
  readonly onHoverShape: (id: string | null) => void
  readonly onSetSelection: (sel: SelectionBuffer | null) => void
  readonly onSetTextDraft: (draft: TextDraft | null) => void
  readonly onCommitTextToPixels: (draft: TextDraft) => void
  readonly onCommitTextToPlaque: (draft: TextDraft) => void
  readonly onPickFg: (hex: string) => void
  readonly onPickBg: (hex: string) => void
  readonly onSwapColors: () => void
  readonly onEditSwatch: (idx: number, hex: string) => void
  readonly onPickShapeStyle: (shape: PaintShape) => void
  readonly onZoomStep: (delta: number) => void
  readonly onResizeDoc: (w: number, h: number) => void
  readonly onCursorInfo: (pos: Point2D | null, size: Point2D | null) => void
  readonly activeMaterial: MaterialPresetId
  readonly activeProfile: ShapeProfile
  readonly activeElevation: number
  readonly activeThickness: number
  readonly activeShadowOpacity: number
  readonly activeShadowBlur: number
  readonly activeEdgeLight: boolean
  readonly activeHoverTilt: boolean
  readonly onSelectMaterial: (id: MaterialPresetId) => void
  readonly onSelectProfile: (p: ShapeProfile) => void
  readonly onSetDrawOnShapes: (v: boolean) => void
  readonly onWipeSelectedInk: () => void
  readonly onChangeShapeParam: (patch: Partial<PaintShape>) => void
  readonly onChangeStudio: (patch: Partial<StudioSettings>) => void
  readonly onLayerAction: (a: 'front' | 'up' | 'down' | 'back' | 'duplicate' | 'flatten' | 'delete') => void
  readonly onFlattenAll: () => void
  readonly onLoadDemo: () => void
  readonly palette: readonly string[]
  readonly cursorPos: Point2D | null
  readonly dragSize: Point2D | null
  readonly activeDialog: ActiveDialog
  readonly onCloseDialog: () => void
  readonly onApplyFlipRotate: (op: 'flip-h' | 'flip-v' | 'rot-90' | 'rot-180' | 'rot-270') => void
  readonly onApplyStretchSkew: (sx: number, sy: number, kx: number, ky: number) => void
}

export function PaintWorkspace(p: PaintWorkspaceProps) {
  void CLASSIC_PALETTE
  return (
    <div ref={p.appRef} className="mp-app">
      <SurfaceCanvas
        id={PAINT_CHROME_CANVAS_ID}
        lighting={p.lighting}
        fov={34}
        overscan={-1}
        style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}
      >
        <Surface.Prewarm surfaces={CHROME_PREWARM_SURFACES} />

        <PaintChromePanel panelStyle="titlebar" className="mp-chrome-slot mp-chrome-slot--titlebar">
          <header className="mp-titlebar">
            <div className="mp-titlebar-left">
              <span className="mp-app-icon" data-mp-depth="raised" aria-hidden>🎨</span>
              <span>untitled - Munari Paint</span>
            </div>
            <div className="mp-title-actions">
              <button type="button" className="mp-title-btn" data-mp-depth="raised" title="Undo (Ctrl+Z)" onClick={p.undo} disabled={p.undoCount === 0}>↶</button>
              <button type="button" className="mp-title-btn" data-mp-depth="raised" title="Redo (Ctrl+Y)" onClick={p.redo} disabled={p.redoCount === 0}>↷</button>
              <button type="button" className="mp-title-btn" data-mp-depth="raised" title="Export PNG" onClick={() => void p.exportPng()}>↓</button>
            </div>
          </header>
        </PaintChromePanel>

        <PaintMenuBar menus={p.menus} />

        <div className="mp-workspace">
          {p.showToolbox && (
            <PaintToolbox
              activeTool={p.tool}
              onSelectTool={p.onSelectTool}
              brushHead={p.brushHead}
              onSelectBrush={p.onSelectBrush}
              eraserSize={p.eraserSize}
              onSelectEraser={p.onSelectEraser}
              airbrushSize={p.airbrushSize}
              onSelectAirbrush={p.onSelectAirbrush}
              lineWidth={p.lineWidth}
              onSelectLineWidth={p.onSelectLineWidth}
              zoom={p.zoom}
              onSelectZoom={p.onSelectZoom}
              transparentSelection={p.transparentSelection}
              onSetTransparentSelection={p.onSetTransparentSelection}
              fillMode={p.fillMode}
              onSelectFillMode={p.onSelectFillMode}
              activeShapeKind={p.activeShapeKind}
              onSelectShapeKind={p.onSelectShapeKind}
            />
          )}

          <PaintStage
            ref={p.stageRef}
            docWidth={p.docWidth}
            docHeight={p.docHeight}
            zoom={p.zoom}
            showGrid={p.showGrid}
            lighting={p.lighting}
            studio={p.studio}
            onMoveLamp={p.onMoveLamp}
            tool={p.tool}
            activeShapeKind={p.activeShapeKind}
            brushHead={p.brushHead}
            eraserSize={p.eraserSize}
            airbrushSize={p.airbrushSize}
            lineWidth={p.lineWidth}
            transparentSelection={p.transparentSelection}
            drawOnShapes={p.drawOnShapes}
            fgColor={p.fgColor}
            bgColor={p.bgColor}
            shapes={p.shapes}
            selectedShapeId={p.selectedShapeId}
            hoveredShapeId={p.hoveredShapeId}
            selection={p.selection}
            textDraft={p.textDraft}
            createDraftShape={p.createDraftShape}
            onCommitSnapshot={p.onCommitSnapshot}
            onAddShape={p.onAddShape}
            onUpdateShape={p.onUpdateShape}
            onSelectShape={p.onSelectShape}
            onHoverShape={p.onHoverShape}
            onSetSelection={p.onSetSelection}
            onSetTextDraft={p.onSetTextDraft}
            onCommitTextToPixels={p.onCommitTextToPixels}
            onCommitTextToPlaque={p.onCommitTextToPlaque}
            onPickColor={(hex, secondary) => (secondary ? p.onPickBg(hex) : p.onPickFg(hex))}
            onPickShapeStyle={p.onPickShapeStyle}
            onZoomStep={p.onZoomStep}
            onResizeDoc={p.onResizeDoc}
            onCursorInfo={p.onCursorInfo}
          />

          {p.showInspector && (
            <PaintInspector
              activeMaterial={p.activeMaterial}
              activeProfile={p.activeProfile}
              activeElevation={p.activeElevation}
              activeThickness={p.activeThickness}
              activeShadowOpacity={p.activeShadowOpacity}
              activeShadowBlur={p.activeShadowBlur}
              activeEdgeLight={p.activeEdgeLight}
              activeHoverTilt={p.activeHoverTilt}
              selectedShape={p.selectedShape}
              shapeCount={p.shapes.length}
              drawOnShapes={p.drawOnShapes}
              studio={p.studio}
              onSelectMaterial={p.onSelectMaterial}
              onSelectProfile={p.onSelectProfile}
              onSetDrawOnShapes={p.onSetDrawOnShapes}
              onWipeSelectedInk={p.onWipeSelectedInk}
              onChangeShapeParam={p.onChangeShapeParam}
              onChangeStudio={p.onChangeStudio}
              onLayerAction={p.onLayerAction}
              onFlattenAll={p.onFlattenAll}
              onLoadDemo={p.onLoadDemo}
            />
          )}
        </div>

        {p.showColorBar && (
          <PaintColorBar
            palette={p.palette}
            fgColor={p.fgColor}
            bgColor={p.bgColor}
            onPickFg={p.onPickFg}
            onPickBg={p.onPickBg}
            onSwap={p.onSwapColors}
            onEditSwatch={p.onEditSwatch}
          />
        )}

        <PaintStatusBar
          tool={p.tool}
          cursorPos={p.cursorPos}
          dragSize={p.dragSize}
          zoom={p.zoom}
          lightMode={p.studio.lightMode}
        />

        <PaintDialogs
          activeDialog={p.activeDialog}
          docWidth={p.docWidth}
          docHeight={p.docHeight}
          lighting={p.lighting}
          onClose={p.onCloseDialog}
          onApplyAttributes={p.onResizeDoc}
          onApplyFlipRotate={p.onApplyFlipRotate}
          onApplyStretchSkew={p.onApplyStretchSkew}
        />
      </SurfaceCanvas>
    </div>
  )
}
