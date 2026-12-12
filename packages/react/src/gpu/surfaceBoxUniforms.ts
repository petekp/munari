// Surface box uniforms — the custom uniform a dynamic driver's `surface-texture`
// slot fills with its Surface's box.
//
// The law: the driver reads the box from the slot's `SurfaceTexture` when a
// draw binds the material and merges it into the caller's latest values, so
// no caller writes that field and a box that moves between writes still
// reaches the buffer. Until 2026-12-12 the Refraction lens copied
// `boxRect()` into its uniform from `onFrame`, and any `onFrame` made the
// canvas redraw on every scroll: gate:gpu-scroll-sync counted 11 frames for a
// 200 px scroll against 3 for plain Surfaces (sampled-surfaces.md #95).
//
// Ownership: `dynamicTextures.ts` builds the driver and binds the slot's
// texture; this module owns the box field.

import type { DynamicBoundSlot, DynamicTextureSlot } from './externalTexture'
import type { MaterialManifest } from './manifest'
import type { SurfaceTexture } from './surfaceTextureHandle'

/** The custom uniform fields a `surface-texture` slot can write its box into: 4-float vectors. */
export type SurfaceBoxField<TValues> = {
  [K in keyof TValues]: TValues[K] extends readonly [number, number, number, number] ? K : never
}[keyof TValues] & string

/** The values a dynamic driver's callers write: every custom uniform except the boxes its `surface-texture` slots own. */
export type DynamicDriverValues<TValues, TBoxField extends string> = [TBoxField] extends [never] ? TValues : Omit<TValues, TBoxField>

type SurfaceBox = readonly [number, number, number, number]

export interface SurfaceBoxBinding {
  readonly field: string
  readonly texture: { readonly current: SurfaceTexture | null }
  readonly initial: SurfaceBox
}

export function boundSlot(slot: DynamicTextureSlot): DynamicBoundSlot {
  if (slot.kind !== 'surface-texture') return slot
  const { textureBinding, samplerBinding, filter, mipmapFilter, addressMode, texture } = slot
  return { kind: 'texture-2d', textureBinding, samplerBinding, filter, mipmapFilter, addressMode, getView: (renderer) => texture.current?.getView(renderer) ?? null }
}

/** The box fields of a driver's slots; throws when a slot names a field that is not a 4-float custom uniform. */
export function surfaceBoxBindings<TValues, TBoxField extends SurfaceBoxField<TValues>>(
  manifest: MaterialManifest<TValues>,
  slots: readonly DynamicTextureSlot<TBoxField>[],
): readonly SurfaceBoxBinding[] {
  const initial = manifest.customUniforms?.initial
  return slots.flatMap((slot) => {
    if (slot.kind !== 'surface-texture' || slot.boxUniform === undefined) return []
    const value = initial?.[slot.boxUniform]
    // The type already requires a 4-number field; this catches a JavaScript caller or a manifest without that initial value.
    if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
      throw new Error(`${manifest.name}: the surface-texture slot at binding ${slot.textureBinding} writes its box into "${slot.boxUniform}", which is not a 4-float custom uniform`)
    }
    const box: SurfaceBox = [value[0], value[1], value[2], value[3]]
    return [{ field: slot.boxUniform, texture: slot.texture, initial: box }]
  })
}

const sameBox = (a: SurfaceBox, b: SurfaceBox) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]

export interface SurfaceBoxWriter<TValues, TBoxField extends string> {
  /** Writes the caller's values with each slot's current box in its field. */
  readonly write: (values: DynamicDriverValues<TValues, TBoxField>) => void
  /** Writes the latest values again when a slot's box changed since the last write. */
  readonly sync: () => void
}

export function createSurfaceBoxWriter<TValues, TBoxField extends string>(
  boxes: readonly SurfaceBoxBinding[],
  initial: TValues | undefined,
  writeAll: (values: TValues) => void,
): SurfaceBoxWriter<TValues, TBoxField> {
  const boxesNow = boxes.map((box) => box.initial)
  let written: DynamicDriverValues<TValues, TBoxField> | null = null
  const withBoxes = (values: DynamicDriverValues<TValues, TBoxField> | TValues): TValues => {
    const boxFields = Object.fromEntries(boxes.map((box, i) => [box.field, boxesNow[i]]))
    // SAFETY: `values` holds every field of TValues except the box fields, which `boxFields` adds.
    return Object.assign({}, values, boxFields) as TValues
  }
  return {
    write(values) {
      if (boxes.length === 0) {
        // SAFETY: with no box fields, DynamicDriverValues<TValues, never> is TValues.
        writeAll(values as TValues)
        return
      }
      written = values
      writeAll(withBoxes(values))
    },
    sync() {
      let changed = false
      boxes.forEach((box, i) => {
        const next = box.texture.current?.boxRect() ?? box.initial
        const current = boxesNow[i]
        if (current && sameBox(next, current)) return
        boxesNow[i] = next
        changed = true
      })
      if (!changed) return
      if (written) writeAll(withBoxes(written))
      else if (initial) writeAll(withBoxes(initial))
    },
  }
}
