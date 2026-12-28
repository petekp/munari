// Surface.View — an optional destination for one retained HTML tree.
// The div is a layout box. Input and accessible content belong to the original.

import type { CSSProperties, Ref } from 'react'

export type SurfaceViewProps = {
  readonly id?: string
  readonly ref?: Ref<HTMLDivElement>
  readonly className?: string
  readonly style?: CSSProperties
  readonly hidden?: boolean
  /** Keep the entire region visible, or fill the box with a centred crop. Defaults to contain. */
  readonly fit?: 'contain' | 'cover'
  /** Defaults to the source's pointer policy. A decorative view can opt out. */
  readonly pointerEvents?: 'none'
  /** Higher numbers paint later, including when two views overlap. */
  readonly renderOrder?: number
} & (
  | { readonly from?: undefined; readonly through?: never }
  | {
    /** The data-munari-anchor to show. Omit both names for the full surface. */
    readonly from: string
    /** Include everything between the two named boxes, endpoints included. */
    readonly through?: string
  }
)
