// Stress three.js device loss — a three.js `SurfaceCanvas` whose device is
// lost while every Surface on it stands in the scene.
//
// The law (decisions.md #73): a lost renderer returns every Surface on its
// canvas to the page before `onRendererLost` runs, then a replacement
// renderer lifts them again. The page HTML keeps its mount, field node and
// typed value throughout (#45). Only the `/gpu` canvas was checked until
// 2026-12-20; this section holds the three.js canvas to the same order.
//
// Three loses a WebGPU device only when the GPU process crashes or on
// `destroy()`, which it ignores as its own dispose. So while this section is
// mounted, each new device's `lost` promise is one the section resolves,
// which runs Three's own loss handler, as the genie-drain probe does. A
// renderer on the WebGL 2 fallback loses its context through
// `WEBGL_lose_context`.
//
// Ownership: the harness judges; this section owns the fixture and its
// checks.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { CARD_HEIGHT, CARD_WIDTH, createCardRecords, retentionFaults, StressCard, typeNotes, type CardRecord } from './stressCard'
import { checkFaults, checkOutcome } from './stressFaults'
import { useStressScript, type StressSectionProps } from './stressHarness'

const CANVAS_ID = 'stress-device-loss-three'
// Cards per pressure step: the loss is a property of the canvas, so a few
// cards show it.
const CARDS_PER_PRESSURE = 2
const READY_LIMIT_MS = 10_000
const SCENE_LIMIT_MS = 15_000
const RECOVERY_LIMIT_MS = 15_000

export const CHECKS = [
  'canvas ready',
  'every Surface reaches the scene',
  'a loss reaches onRendererLost',
  'every Surface is back on the page when the renderer is lost',
  'a replacement renderer lifts every Surface again',
  'content keeps its mount, field node and typed note through the loss',
] as const

interface DeviceLoss {
  readonly reason: GPUDeviceLostReason
  readonly message: string
}

interface LosableDevice {
  readonly device: GPUDevice
  readonly lose: (info: DeviceLoss) => void
}

function makeDevicesLosable(devices: LosableDevice[]): () => void {
  if (!('GPUAdapter' in globalThis)) return () => {}
  const requestDevice = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = async function requestLosableDevice(this: GPUAdapter, ...args: Parameters<GPUAdapter['requestDevice']>) {
    const device = await requestDevice.apply(this, args)
    let lose: LosableDevice['lose'] = () => {}
    const lost = new Promise<DeviceLoss>((resolve) => { lose = resolve })
    Object.defineProperty(device, 'lost', { value: lost })
    devices.push({ device, lose })
    return device
  }
  return () => { GPUAdapter.prototype.requestDevice = requestDevice }
}

function loseRenderer(devices: readonly LosableDevice[], canvas: HTMLCanvasElement | null | undefined): boolean {
  if (devices.length > 0) {
    for (const { device, lose } of devices) {
      lose({ reason: 'unknown', message: 'stress device loss' })
      queueMicrotask(() => device.destroy())
    }
    return true
  }
  const extension = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')
  if (!extension) return false
  extension.loseContext()
  return true
}

function LossCell({ index, record, inScene, presentations }: {
  index: number
  record: CardRecord
  inScene: boolean
  presentations: (SurfacePresentation | null)[]
}) {
  return (
    <div className="stress-cell" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
      <Surface canvasId={CANVAS_ID} inScene={inScene}
        onPresentationChange={(presentation) => { presentations[index] = presentation }}>
        <StressCard index={index} color="before" record={record} />
      </Surface>
    </div>
  )
}

export default function DeviceLossThreeSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const presentations = useMemo<(SurfacePresentation | null)[]>(() => Array.from({ length: count }, () => null), [count])
  const devices = useRef<LosableDevice[]>([])
  const losses = useRef<(SurfacePresentation | null)[][]>([])
  const created = useRef(0)
  const canvasHost = useRef<HTMLDivElement>(null)
  const [losable, setLosable] = useState(false)
  const [inScene, setInScene] = useState(false)

  useLayoutEffect(() => {
    const restore = makeDevicesLosable(devices.current)
    setLosable(true)
    return restore
  }, [])

  const everyInScene = () => presentations.every((presentation) => presentation === 'scene')

  useStressScript(ctx, finish, async () => {
    const ready = await ctx.until(() => created.current === 1, READY_LIMIT_MS)
    ctx.check('canvas ready', ready, ready ? 'onCreated fired' : `no onCreated in ${READY_LIMIT_MS} ms`)
    if (!ready) return
    typeNotes(records)
    const fields = records.map((record) => record.field)

    setInScene(true)
    const lifted = await ctx.until(everyInScene, SCENE_LIMIT_MS)
    checkFaults(ctx, 'every Surface reaches the scene',
      presentations.flatMap((presentation, index) => (presentation === 'scene' ? [] : [`card ${index}: ${presentation ?? 'null'}`])),
      `${count} Surfaces reported scene`)
    if (!lifted) return

    const simulated = loseRenderer(devices.current, canvasHost.current?.querySelector('canvas'))
    const seen = simulated && await ctx.until(() => losses.current.length === 1, RECOVERY_LIMIT_MS)
    checkOutcome(ctx, 'a loss reaches onRendererLost', seen, `${devices.current.length > 0 ? 'device' : 'context'} lost, onRendererLost once`,
      () => (simulated ? `onRendererLost ${losses.current.length} times in ${RECOVERY_LIMIT_MS} ms` : 'no losable device or WebGL context'))
    const atLoss = losses.current[0] ?? []
    checkFaults(ctx, 'every Surface is back on the page when the renderer is lost',
      seen ? atLoss.flatMap((presentation, index) => (presentation === 'page' ? [] : [`card ${index}: ${presentation ?? 'null'}`])) : ['no loss reached onRendererLost'],
      `${count} Surfaces reported page inside onRendererLost`)

    const replaced = await ctx.until(() => created.current === 2, RECOVERY_LIMIT_MS)
    const relifted = replaced && await ctx.until(everyInScene, SCENE_LIMIT_MS)
    checkOutcome(ctx, 'a replacement renderer lifts every Surface again', relifted, `${count} Surfaces back in the scene on the second renderer`,
      () => (replaced ? `presentations ${presentations.map((presentation) => presentation ?? 'null').join(',')}` : `onCreated ${created.current} times`))
    checkFaults(ctx, 'content keeps its mount, field node and typed note through the loss', retentionFaults(records, fields), `${count} cards`)
  })

  return (
    <div className="stress-grid">
      {records.map((record, index) => (
        <LossCell key={index} index={index} record={record} inScene={inScene} presentations={presentations} />
      ))}
      <div ref={canvasHost}>
        {losable ? (
          <SurfaceCanvas id={CANVAS_ID} camera={{ fov: 75 }} frameloop="always" softwareRendering="allow"
            style={{ position: 'fixed', inset: 0 }}
            onCreated={() => { created.current += 1 }}
            onRendererLost={() => { losses.current.push([...presentations]) }} />
        ) : null}
      </div>
    </div>
  )
}
