// Studio spring motion — keep the scene until the flat card has a color draw.
// Surface.onFrame precedes draw admission. Only a receipt from the card's own
// material can distinguish that draw from a warm-up or a withheld submission.

import { useLayoutEffect, useMemo, useState } from 'react'
import {
  Surface,
  createManifestDriver,
  requestGpuFrame,
  type GpuMaterial,
  type GpuMaterialFactory,
  type MaterialManifest,
  type SurfaceFrameContext,
  type SurfacePose,
  type SurfaceProps,
} from '@petepetrash/munari/gpu'
import type { LiftPoseTarget } from '../../behaviors/compose'
import { createSpring, createSpringGroup, type SpringConfig, type SpringHandle } from '../../behaviors/spring'

type SpringMotion<K extends string> = SpringConfig & {
  readonly type: 'spring'
  readonly offset: Required<LiftPoseTarget>
  readonly uniforms: Record<K, number>
}

type MaterialDraw<K extends string, U> = (material: MaterialManifest<U>, settled: (key: K) => boolean) => void

type MotionProps<K extends string, U extends Record<K, number>> =
  Pick<SurfaceProps<U>, 'canvasId' | 'size' | 'segments' | 'effects' | 'children' | 'onPresentationChange'> & {
    readonly inScene: boolean
    readonly material: MaterialManifest<U>
    readonly uniforms: NoInfer<U>
    readonly motion: SpringMotion<K>
    readonly onFrame?: (frame: { readonly pose: Readonly<SurfacePose> }) => void
    readonly onMaterialDraw?: MaterialDraw<K, U>
  }

type CardState = 'page' | 'scene' | 'flat'

const PAGE_OFFSET = { x: 0, y: 0, z: 0, rx: 0, ry: 0 }

// The replacement must already cast the bent silhouette on its first draw.
// The mask compiler calls only the first listener, so expose the mask once built.
function prepareShadow(card: GpuMaterial): GpuMaterial {
  const mask = card.shadowMask
  if (!mask || !card.deformsVertices) return card
  let prepared = false
  const ready = card.ready.then(() => {
    if (!card.isReady()) return
    return new Promise<void>((resolve, reject) => {
      const finish = () => {
        if (mask.failed()) return reject(new Error('The flight card shadow could not compile'))
        prepared = true
        resolve()
      }
      if (mask.pipeline(finish) || mask.failed()) finish()
    })
  })
  return {
    ...card, ready,
    isReady: () => prepared && card.isReady(),
    get shadowMask() { return prepared ? mask : undefined },
  }
}

function createCardMotion<K extends string, U extends Record<K, number>>(
  initial: SpringConfig,
  landed: () => void,
) {
  const config = { ...initial }
  const offsets = createSpringGroup<keyof typeof PAGE_OFFSET>(PAGE_OFFSET, config)
  const fields = new Map<K, SpringHandle>()
  let awaitingFlatDraw = false
  let reportDraw: MaterialDraw<K, U> | undefined

  function settled(key: K) {
    const state = fields.get(key)?.get()
    return !state || (state.value === state.target && state.velocity === 0)
  }

  function factoryFor(material: MaterialManifest<U>): GpuMaterialFactory {
    const { factory } = createManifestDriver(material)
    return {
      sampleViewFormat: factory.sampleViewFormat,
      create(renderer) {
        const card = prepareShadow(factory.create(renderer))
        return {
          ...card,
          get shadowMask() { return card.shadowMask },
          ensureBindGroup(view, sampler) {
            const group = card.ensureBindGroup(view, sampler)
            if (group && (awaitingFlatDraw || reportDraw)) {
              renderer.onSamplingDrawComplete(receipt => {
                if (!receipt.colorWritten || !receipt.triangles || receipt.samplesPending) return
                reportDraw?.(material, settled)
                if (awaitingFlatDraw) landed()
              })
            }
            return group
          },
        }
      },
    }
  }

  function step(ctx: SurfaceFrameContext<U>, lifted: boolean, motion: SpringMotion<K>, base: U, onDraw?: MaterialDraw<K, U>) {
    reportDraw = onDraw
    awaitingFlatDraw = false
    config.stiffness = motion.stiffness
    config.damping = motion.damping
    config.mass = motion.mass
    config.precision = motion.precision
    config.velocityPrecision = motion.velocityPrecision
    if (ctx.presentation !== 'scene') {
      offsets.snap(PAGE_OFFSET)
      fields.clear()
      ctx.setUniforms(base)
      return false
    }

    offsets.setTargets(lifted ? motion.offset : PAGE_OFFSET)
    const moving = ctx.dtMs > 0 ? offsets.step(ctx.dtMs) : offsets.isActive()
    let shading = false
    const values = { ...motion.uniforms }
    for (const key in values) {
      let field = fields.get(key)
      if (!field) {
        field = createSpring(base[key], config)
        fields.set(key, field)
      }
      field.setTarget(lifted ? motion.uniforms[key] : base[key])
      if (ctx.dtMs > 0) field.step(ctx.dtMs)
      values[key] = field.get().value
      if (!settled(key)) shading = true
    }
    const offset = offsets.values()
    const pose = ctx.basePose
    ctx.setPose({
      ...pose,
      x: pose.x + offset.x,
      y: pose.y + offset.y,
      z: pose.z + offset.z,
      rx: (pose.rx ?? 0) + offset.rx,
      ry: (pose.ry ?? 0) + offset.ry,
    })
    ctx.setUniforms({ ...base, ...values })
    if (moving || shading) return true

    awaitingFlatDraw = !lifted && ctx.phase === 'gl'
    if (!awaitingFlatDraw || !ctx.pageRect) return false
    const { left, top, width, height } = ctx.viewport
    const { left: x, top: y, right, bottom } = ctx.pageRect
    return right > left && bottom > top && x < left + width && y < top + height
  }

  return { factoryFor, step }
}

export function MotionSurface<K extends string, U extends Record<K, number>>({
  inScene, motion, material, uniforms, onFrame, onMaterialDraw, onPresentationChange, ...props
}: MotionProps<K, U>) {
  const [state, setState] = useState<CardState>('page')
  const [card] = useState(() => createCardMotion<K, U>(motion, () => setState('flat')))
  const materialFactory = useMemo(() => card.factoryFor(material), [card, material])

  useLayoutEffect(() => {
    if (inScene && state === 'flat') setState('scene')
    requestGpuFrame(props.canvasId)
  }, [inScene, state, materialFactory, props.canvasId, motion.offset, motion.uniforms, uniforms,
    motion.stiffness, motion.damping, motion.mass, motion.precision, motion.velocityPrecision])

  return (
    <Surface<U>
      {...props}
      inScene={inScene || state === 'scene'}
      materialFactory={materialFactory}
      onFrame={ctx => {
        const active = card.step(ctx, inScene, motion, uniforms, onMaterialDraw)
        onFrame?.({ pose: ctx.pose })
        return active
      }}
      onPresentationChange={next => {
        setState(next === 'scene' ? 'scene' : 'page')
        onPresentationChange?.(next)
      }}
    />
  )
}
