// Light lamp content — what the lamp hands the page it lights, and the props
// it takes.

import type { ReactNode, RefObject } from 'react'
import type { LightFlyerStore } from './lightFlyer'

/** What the lamp hands its content: refs to attach, and the light's height. */
export interface LightContent {
  /** The block the first placement measures; its resizes rebuild the masks. */
  mastheadRef: RefObject<HTMLElement | null>
  /** A three-line headline casts glyph shadows. Leave these detached for none. */
  headingRef: RefObject<HTMLHeadingElement | null>
  lineRefs: readonly [RefObject<HTMLSpanElement | null>, RefObject<HTMLSpanElement | null>, RefObject<HTMLSpanElement | null>]
  lightHeight: number
  onLightHeight: (height: number) => void
  degraded: boolean
}

export interface LightLampProps {
  flyer: LightFlyerStore
  children: (content: LightContent) => ReactNode
  effectsEnabled: boolean
  onReady: (mode: 'enhanced' | 'native') => void
  /** The scrolling page; scroll events re-frame the masks. */
  pageRef: RefObject<HTMLDivElement | null>
  /** The page body every `[data-relief]` element lives under, and the masks' anchor. */
  innerRef: RefObject<HTMLElement | null>
}
