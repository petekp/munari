// Paint inspector — docked Windows 95 side panel exposing Munari's physical
// materials, sculpt profiles, elevation/thickness/shadow controls, edge light,
// hover tilt, studio lighting rig, and selected-shape layer actions.

import { PaintChromePanel } from './PaintChromePanel'
import { PaintWin95Checkbox, PaintWin95Slider } from './PaintWin95Controls'
import { MATERIAL_CATALOG, MATERIAL_GROUPS } from './paintMaterials'
import { getMaterialReactionHint } from './paintSurfaceInk'
import type {
  LightMode,
  MaterialPresetId,
  PaintShape,
  ShapeProfile,
  StudioSettings,
} from './paintTypes'

const PROFILE_OPTIONS: readonly { readonly id: ShapeProfile; readonly label: string }[] = [
  { id: 'flat', label: 'Flat' },
  { id: 'slab', label: 'Slab' },
  { id: 'pillow', label: 'Pillow' },
  { id: 'dish', label: 'Dish' },
  { id: 'crumpled', label: 'Crump' },
]

const LIGHT_MODES: readonly { readonly id: LightMode; readonly label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'pointer', label: 'Pointer' },
  { id: 'drag', label: 'Lamp' },
]

export interface PaintInspectorProps {
  readonly activeMaterial: MaterialPresetId
  readonly activeProfile: ShapeProfile
  readonly activeElevation: number
  readonly activeThickness: number
  readonly activeShadowOpacity: number
  readonly activeShadowBlur: number
  readonly activeEdgeLight: boolean
  readonly activeHoverTilt: boolean
  readonly selectedShape: PaintShape | null
  readonly shapeCount: number
  readonly drawOnShapes: boolean
  readonly studio: StudioSettings
  readonly onSelectMaterial: (id: MaterialPresetId) => void
  readonly onSelectProfile: (profile: ShapeProfile) => void
  readonly onSetDrawOnShapes: (enabled: boolean) => void
  readonly onWipeSelectedInk: () => void
  readonly onChangeShapeParam: (
    patch: Partial<Pick<PaintShape, 'elevation' | 'thickness' | 'shadowOpacity' | 'shadowBlur' | 'edgeLight' | 'hoverTilt' | 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
  ) => void
  readonly onChangeStudio: (patch: Partial<StudioSettings>) => void
  readonly onLayerAction: (action: 'front' | 'up' | 'down' | 'back' | 'duplicate' | 'flatten' | 'delete') => void
  readonly onFlattenAll: () => void
  readonly onLoadDemo: () => void
}

export function PaintInspector({
  activeMaterial,
  activeProfile,
  activeElevation,
  activeThickness,
  activeShadowOpacity,
  activeShadowBlur,
  activeEdgeLight,
  activeHoverTilt,
  selectedShape,
  shapeCount,
  drawOnShapes,
  studio,
  onSelectMaterial,
  onSelectProfile,
  onSetDrawOnShapes,
  onWipeSelectedInk,
  onChangeShapeParam,
  onChangeStudio,
  onLayerAction,
  onFlattenAll,
  onLoadDemo,
}: PaintInspectorProps) {
  const mat = selectedShape?.material ?? activeMaterial
  const prof = selectedShape?.profile ?? activeProfile
  const elev = selectedShape?.elevation ?? activeElevation
  const thick = selectedShape?.thickness ?? activeThickness
  const shadOp = selectedShape?.shadowOpacity ?? activeShadowOpacity
  const shadBlur = selectedShape?.shadowBlur ?? activeShadowBlur
  const edge = selectedShape?.edgeLight ?? activeEdgeLight
  const tilt = selectedShape?.hoverTilt ?? activeHoverTilt

  return (
    <PaintChromePanel panelStyle="panel" className="mp-chrome-slot mp-chrome-slot--inspector">
      <aside className="mp-inspector" aria-label="Materials and Studio">
        <div className="mp-panel-header" data-mp-depth="raised">
          <span>Materials &amp; Studio</span>
          <span className="mp-badge">{shapeCount}</span>
        </div>

        <div className="mp-inspector-scroll">
          <section className="mp-section" data-mp-depth="ridge">
            <div className="mp-section-title">
              {selectedShape ? `Selected: ${selectedShape.kind}` : 'Next Shape Material'}
            </div>
            <div className="mp-seg-row" role="group" aria-label="Draw target">
              <button
                type="button"
                className="mp-seg-btn"
                data-mp-depth="raised"
                aria-pressed={drawOnShapes}
                onClick={() => onSetDrawOnShapes(true)}
              >
                3D + Canvas
              </button>
              <button
                type="button"
                className="mp-seg-btn"
                data-mp-depth="raised"
                aria-pressed={!drawOnShapes}
                onClick={() => onSetDrawOnShapes(false)}
              >
                Backdrop Only
              </button>
            </div>
            {MATERIAL_GROUPS.map((group) => (
              <div key={group} className="mp-mat-group">
                <div className="mp-mat-group-label">{group}</div>
                <div className="mp-mat-grid">
                  {MATERIAL_CATALOG.filter((m) => m.group === group).map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className="mp-mat-btn"
                      data-mp-depth="raised"
                      aria-pressed={mat === entry.id}
                      title={entry.label}
                      onClick={() => onSelectMaterial(entry.id)}
                    >
                      <span className="mp-mat-chip" style={{ background: entry.swatch }} />
                      <span className="mp-mat-name">{entry.shortLabel}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <p className="mp-reaction-hint" data-mp-depth="sunken">{getMaterialReactionHint(mat)}</p>
          </section>

          <section className="mp-section" data-mp-depth="ridge">
            <div className="mp-section-title">Sculpt Profile</div>
            <div className="mp-seg-row">
              {PROFILE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="mp-seg-btn"
                  data-mp-depth="raised"
                  aria-pressed={prof === opt.id}
                  onClick={() => onSelectProfile(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

          <PaintWin95Slider
            label="Height"
            min={0}
            max={64}
            value={elev}
            display={String(Math.round(elev))}
            onChange={(v) => onChangeShapeParam({ elevation: v })}
          />
          <PaintWin95Slider
            label="Bevel"
            min={2}
            max={48}
            value={thick}
            display={String(Math.round(thick))}
            onChange={(v) => onChangeShapeParam({ thickness: v })}
          />
          <PaintWin95Slider
            label="Shadow"
            min={0}
            max={0.75}
            step={0.02}
            value={shadOp}
            display={`${Math.round(shadOp * 100)}%`}
            onChange={(v) => onChangeShapeParam({ shadowOpacity: v })}
          />
          <PaintWin95Slider
            label="Softness"
            min={2}
            max={36}
            value={shadBlur}
            display={String(Math.round(shadBlur))}
            onChange={(v) => onChangeShapeParam({ shadowBlur: v })}
          />

          <div className="mp-check-row">
            <PaintWin95Checkbox
              label="Edge light"
              checked={edge}
              onChange={(v) => onChangeShapeParam({ edgeLight: v })}
            />
            <PaintWin95Checkbox
              label="Hover lift"
              checked={tilt}
              onChange={(v) => onChangeShapeParam({ hoverTilt: v })}
            />
          </div>
        </section>

        <section className="mp-section" data-mp-depth="ridge">
          <div className="mp-section-title">Studio Lighting</div>
          <div className="mp-seg-row">
            {LIGHT_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className="mp-seg-btn"
                data-mp-depth="raised"
                aria-pressed={studio.lightMode === m.id}
                onClick={() => onChangeStudio({ lightMode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
          <PaintWin95Slider
            label="Lamp Z"
            min={180}
            max={950}
            value={studio.lampZ}
            display={String(Math.round(studio.lampZ))}
            onChange={(v) => onChangeStudio({ lampZ: v })}
          />
          <div className="mp-check-row">
            <PaintWin95Checkbox
              label="Softbox"
              checked={studio.softbox}
              onChange={(v) => onChangeStudio({ softbox: v })}
            />
            <PaintWin95Checkbox
              label="Window"
              checked={studio.reflectedWindow}
              onChange={(v) => onChangeStudio({ reflectedWindow: v })}
            />
          </div>
        </section>

        <section className="mp-section" data-mp-depth="ridge">
          <div className="mp-section-title">Shape Actions</div>
          {selectedShape ? (
            <>
              <div className="mp-coord-grid">
                <label>X <input data-mp-depth="sunken" type="number" value={Math.round(selectedShape.x)} onChange={(e) => onChangeShapeParam({ x: Number(e.target.value) })} /></label>
                <label>Y <input data-mp-depth="sunken" type="number" value={Math.round(selectedShape.y)} onChange={(e) => onChangeShapeParam({ y: Number(e.target.value) })} /></label>
                <label>W <input data-mp-depth="sunken" type="number" min={12} value={Math.round(selectedShape.width)} onChange={(e) => onChangeShapeParam({ width: Math.max(12, Number(e.target.value)) })} /></label>
                <label>H <input data-mp-depth="sunken" type="number" min={12} value={Math.round(selectedShape.height)} onChange={(e) => onChangeShapeParam({ height: Math.max(12, Number(e.target.value)) })} /></label>
              </div>
              <div className="mp-action-grid">
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('front')}>Front</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('up')}>Up</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('down')}>Down</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('back')}>Back</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('duplicate')}>Dup</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={onWipeSelectedInk}>Wipe</button>
                <button type="button" className="mp-btn" data-mp-depth="raised" onClick={() => onLayerAction('flatten')}>Flatten</button>
                <button type="button" className="mp-btn mp-btn--danger" data-mp-depth="raised" onClick={() => onLayerAction('delete')}>Delete</button>
              </div>
            </>
          ) : (
            <p className="mp-empty-note">Select a shape on the canvas to adjust its position, stacking order, or flatten it to pixels.</p>
          )}
          <div className="mp-action-row">
            <button type="button" className="mp-btn" data-mp-depth="raised" disabled={shapeCount === 0} onClick={onFlattenAll}>Flatten All</button>
            <button type="button" className="mp-btn" data-mp-depth="raised" onClick={onLoadDemo}>Demo Scene</button>
          </div>
        </section>
      </div>
    </aside>
    </PaintChromePanel>
  )
}
