// Stress /gpu materials — every material and finish the lab ships, switched
// on many Surfaces every few frames, then read back from the canvas.
//
// The law: a Material Manifest or a finish that the renderer accepts builds a
// pipeline, draws pixels that differ from the unlit draw of the same content,
// and leaves the device without an error, however often the Surface changes
// material before the pipeline finishes (decisions.md #85, #79, renderer.md).
// A Surface whose material cannot be built reports `material-unavailable`
// (decisions.md #117) and keeps its page, so a refusal is visible in status.
// A Surface whose material declares vertex attributes it never set draws
// nothing and keeps its page, and the other Surfaces draw on.
//
// Ownership: the harness judges; this section owns the fixture. The data
// texture, DOM texture, external video, LTC table and key light checks use
// the public builders of `@petepetrash/munari/gpu` once each, on one cell.

import { useEffect, useMemo, useRef, useState } from 'react'
import { createDynamicManifestDriver, createGpuDataTexture, createManifestDriver, createSurfaceLight, requestGpuFrame, SurfaceCanvas, type GpuRenderer, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { foilManifest } from '../gpu-studio/materials/foil.material.gen'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { DomTextureCell, TextureCell, UnfitAttributesCell, VariantCell, type DomTextureHandles } from './stressMaterialsGpuCells'
import { checkDataTexture, checkDevice, checkDomTexture, checkExternalVideo, checkKeyLight, checkLtcTables, checkManifestDriver, checkSettledMaterials, checkUnfitAttributes, checkUnlitBaseline, runStorm } from './stressMaterialsGpuChecks'
import { CANVAS_ID, KEY_BRIGHT, READY_LIMIT_MS } from './stressMaterialsGpuConstants'
import { externalVideoManifest, sampledTextureManifest } from './stressMaterialsGpuManifests'
import { type Rig, type VideoFixture } from './stressMaterialsGpuRig'
import { CELL_COUNT, DATA_CELL, DOM_CELL, DRIVER_CELL, SHORT_ATTRIBUTES_CELL, UNLIT, VARIANTS, VIDEO_CELL, WITHHELD_ATTRIBUTES_CELL, type Variant } from './stressMaterialsGpuVariants'

export const CHECKS = [
  'canvas ready',
  'every Surface draws unlit before any material is assigned',
  'no material is refused while Surfaces switch material every few frames',
  'every Surface settles on the last material it was given',
  'every manifest material draws pixels that differ from the unlit draw',
  'every finish preset draws pixels that differ from the unlit draw',
  'a manifest whose vertex attributes were never set keeps its page, draws nothing and refuses',
  'a manifest whose vertex attributes are one vertex short keeps its page, draws nothing and refuses',
  'the device reports no error through the whole run',
  'a manifest driver draws what the same manifest draws through the material prop',
  'a data texture the shader samples reads back the bytes it was given, then the new ones',
  'a DOM texture the shader samples reads back the DOM it captured',
  'an external video imports from a live source and from nothing',
  'an external video slot draws the video',
  'the LTC tables have the documented shape',
  'dimming the key light changes every key-lit finish',
] as const

export default function MaterialsGpuSection({ ctx, finish }: StressSectionProps) {
  const [assignment, setAssignment] = useState<readonly Variant[]>(() => VARIANTS.map(() => UNLIT))
  const [frameloop, setFrameloop] = useState<'demand' | 'manual'>('demand')
  const statuses = useRef<(SurfaceStatus | null)[]>(Array.from({ length: CELL_COUNT }, () => null))
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const canvasHost = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<GpuRenderer | null>(null)
  const deviceErrors = useRef<string[]>([])
  const refusals = useRef<Set<string>>(new Set())
  const domHandles = useRef<DomTextureHandles | null>(null)
  const dataTexture = useMemo(() => createGpuDataTexture('rgba8unorm'), [])
  const dataDriver = useMemo(() => createDynamicManifestDriver(sampledTextureManifest, [
    { textureBinding: 1, samplerBinding: 2, getView: dataTexture.getView },
  ]), [dataTexture])
  const video = useRef<VideoFixture | null>(null)
  const videoDriver = useMemo(() => createDynamicManifestDriver(externalVideoManifest, [
    { kind: 'external-texture', textureBinding: 5, samplerBinding: 4, getSource: () => video.current?.video ?? null },
  ]), [])
  const manifestDriver = useMemo(() => createManifestDriver(foilManifest), [])
  const light = useMemo(() => createSurfaceLight(KEY_BRIGHT), [])
  const lighting = useMemo(() => ({ key: light }), [light])

  const onStatus = (index: number, status: SurfaceStatus) => {
    statuses.current[index] = status
    if (status.reason === 'material-unavailable') refusals.current.add(`${index}`)
  }
  const setCell = (index: number, element: HTMLDivElement | null) => { cells.current[index] = element }

  useEffect(() => () => {
    dataTexture.dispose()
    video.current?.stop()
  }, [dataTexture])

  useStressScript(ctx, finish, async () => {
    const readyBy = await ctx.until(() => rendererRef.current !== null, READY_LIMIT_MS)
    ctx.check('canvas ready', readyBy, readyBy ? 'onReady fired' : `no onReady in ${READY_LIMIT_MS} ms`)
    const renderer = rendererRef.current
    if (!readyBy || !renderer) return
    const rig: Rig = { ctx, renderer, statuses, cells, canvasHost, refusals, deviceErrors, domHandles, dataTexture, video, light, setFrameloop, setAssignment }
    const unlit = await checkUnlitBaseline(rig)
    if (!unlit) return
    await runStorm(rig)
    await checkSettledMaterials(rig, unlit)
    await checkUnfitAttributes(rig)
    await checkManifestDriver(rig)
    await checkDataTexture(rig)
    await checkDomTexture(rig)
    await checkExternalVideo(rig)
    await checkLtcTables(ctx)
    await checkKeyLight(rig)
    checkDevice(rig)
  })

  return (
    <div className="stress-grid">
      {VARIANTS.map((_, index) => (
        <VariantCell key={VARIANTS[index]?.name} index={index} variant={assignment[index] ?? UNLIT} onStatus={onStatus} setCell={setCell} />
      ))}
      <TextureCell index={DATA_CELL} factory={dataDriver.factory} onStatus={onStatus} setCell={setCell} />
      <DomTextureCell index={DOM_CELL} handles={domHandles} onStatus={onStatus} setCell={setCell} />
      <TextureCell index={VIDEO_CELL} factory={videoDriver.factory} onStatus={onStatus} setCell={setCell} />
      <TextureCell index={DRIVER_CELL} factory={manifestDriver.factory} onStatus={onStatus} setCell={setCell} />
      <UnfitAttributesCell index={WITHHELD_ATTRIBUTES_CELL} fault="withheld" onStatus={onStatus} setCell={setCell} />
      <UnfitAttributesCell index={SHORT_ATTRIBUTES_CELL} fault="short" onStatus={onStatus} setCell={setCell} />
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow" lighting={lighting}
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={(renderer) => {
            rendererRef.current = renderer
            renderer.device.addEventListener('uncapturederror', (event) => {
              deviceErrors.current.push(event instanceof GPUUncapturedErrorEvent ? event.error.message : 'uncaptured error')
            })
            requestGpuFrame(CANVAS_ID)
          }} />
      </div>
    </div>
  )
}
