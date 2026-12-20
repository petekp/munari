// Stress materials (/gpu) cells — the React cells that mount one Surface each.
//
// Owns the variant cell, the texture-driven cell and the DOM-texture cell, so the section entry only lays them out.

import { useEffect, useMemo, type ReactElement } from 'react'
import { createDynamicManifestDriver, createManifestDriver, requestGpuFrame, Surface, useGpuDomTexture, type GpuRenderer, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { CANVAS_ID, CELL_HEIGHT, CELL_WIDTH, CONTENT_BODY, CONTENT_RGB, CONTENT_TRANSLUCENT, EXTRA_ATTRIBUTE_VALUE, EXTRA_MESH_SEGMENTS, FISHEYE_EXTRA_ATTRIBUTES, GREEN } from './stressMaterialsGpuConstants'
import { fisheyeLensManifest } from '../gpu-studio/materials/fisheyeLens.material.gen'
import { sampledTextureManifest } from './stressMaterialsGpuManifests'
import { type ManifestSurfaceProps, type Variant } from './stressMaterialsGpuVariants'

interface CellProps {
  readonly index: number
  readonly variant: Variant
  readonly onStatus: (index: number, status: SurfaceStatus) => void
  readonly setCell: (index: number, element: HTMLDivElement | null) => void
}

function fillExtraAttributes(count: number) {
  return (frame: SurfaceFrameContext) => {
    frame.setPose(frame.basePose)
    for (let slot = 0; slot < count; slot++) frame.setExtraAttribute(slot, new Float32Array(frame.geometry.vertexCount).fill(EXTRA_ATTRIBUTE_VALUE))
    return false
  }
}

function drawVariant(variant: Variant, props: ManifestSurfaceProps): ReactElement {
  if (variant.drawManifest) return variant.drawManifest(props)
  return <Surface canvasId={CANVAS_ID} inScene placement="match-dom" finish={variant.finish} {...props} />
}

export function VariantCell({ index, variant, onStatus, setCell }: CellProps) {
  const extra = variant.extraAttributes ?? 0
  const onFrame = useMemo(() => (extra > 0 ? fillExtraAttributes(extra) : undefined), [extra])
  return (
    <div ref={(element) => setCell(index, element)} className="stress-cell" style={{ width: CELL_WIDTH, height: CELL_HEIGHT }}>
      {drawVariant(variant, {
        bleed: variant.bleed,
        segments: extra > 0 ? EXTRA_MESH_SEGMENTS : undefined,
        onFrame,
        onStatusChange: (status) => onStatus(index, status),
        children: <div style={{ width: CELL_WIDTH, height: CELL_HEIGHT, background: variant.translucentContent ? CONTENT_TRANSLUCENT : CONTENT_BODY }} />,
      })}
    </div>
  )
}

interface TextureCellProps {
  readonly index: number
  readonly factory: ReturnType<typeof createManifestDriver>['factory']
  readonly onStatus: (index: number, status: SurfaceStatus) => void
  readonly setCell: (index: number, element: HTMLDivElement | null) => void
}

export function TextureCell({ index, factory, onStatus, setCell }: TextureCellProps) {
  return (
    <div ref={(element) => setCell(index, element)} className="stress-cell" style={{ width: CELL_WIDTH, height: CELL_HEIGHT }}>
      <Surface canvasId={CANVAS_ID} inScene placement="match-dom" materialFactory={factory} onStatusChange={(status) => onStatus(index, status)}>
        <div style={{ width: CELL_WIDTH, height: CELL_HEIGHT, background: CONTENT_RGB }} />
      </Surface>
    </div>
  )
}

function fillShortAttributes(frame: SurfaceFrameContext) {
  frame.setPose(frame.basePose)
  for (let slot = 0; slot < FISHEYE_EXTRA_ATTRIBUTES; slot++) frame.setExtraAttribute(slot, new Float32Array(frame.geometry.vertexCount - 1).fill(EXTRA_ATTRIBUTE_VALUE))
  return false
}

/**
 * fisheyeLens whose two declared vertex attributes the scene gets wrong: `withheld` never sets them, as it has no
 * `onFrame`; `short` sets each one vertex short of the plane.
 */
export function UnfitAttributesCell({ index, fault, onStatus, setCell }: Omit<TextureCellProps, 'factory'> & { readonly fault: 'withheld' | 'short' }) {
  return (
    <div ref={(element) => setCell(index, element)} className="stress-cell" style={{ width: CELL_WIDTH, height: CELL_HEIGHT }}>
      <Surface canvasId={CANVAS_ID} inScene placement="match-dom" material={fisheyeLensManifest} segments={EXTRA_MESH_SEGMENTS}
        onFrame={fault === 'short' ? fillShortAttributes : undefined} onStatusChange={(status) => onStatus(index, status)}>
        <div style={{ width: CELL_WIDTH, height: CELL_HEIGHT, background: CONTENT_RGB }} />
      </Surface>
    </div>
  )
}

export interface DomTextureHandles {
  ready: () => boolean
  refresh: () => void
}

export function DomTextureCell({ index, handles, onStatus, setCell }: Omit<TextureCellProps, 'factory'> & { readonly handles: { current: DomTextureHandles | null } }) {
  const texture = useGpuDomTexture({ size: [CELL_WIDTH, CELL_HEIGHT], format: 'rgba8unorm', onPaint: () => requestGpuFrame(CANVAS_ID) })
  const driver = useMemo(() => createDynamicManifestDriver(sampledTextureManifest, [
    { textureBinding: 1, samplerBinding: 2, getView: (renderer: GpuRenderer) => texture.getView(renderer) },
  ]), [texture])
  useEffect(() => {
    handles.current = { ready: texture.ready, refresh: texture.refresh }
    return () => { handles.current = null }
  }, [handles, texture])
  return (
    <>
      <div ref={texture.dockRef} style={{ display: 'contents', pointerEvents: 'none' }} />
      {texture.portal(<div style={{ width: CELL_WIDTH, height: CELL_HEIGHT, background: `rgb(${GREEN.join(', ')})` }} />)}
      <TextureCell index={index} factory={driver.factory} onStatus={onStatus} setCell={setCell} />
    </>
  )
}
