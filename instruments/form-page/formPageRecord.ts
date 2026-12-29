// Form page record — what checks read and drive, on `window.__formPage`.
//
// It holds the rise on every scene frame, each change of presenter and each save.
import type { SurfacePresentation, useSurfaceStatus } from '@petepetrash/munari'

interface FormPageRecord {
  frames: { t: number; amount: number; presented: SurfacePresentation; requested: boolean }[]
  holds: { t: number; presentation: SurfacePresentation; progress: number }[]
  actions: { t: number; trusted: boolean; saves: number }[]
  status: ReturnType<typeof useSurfaceStatus> | null
  sceneResolved: boolean
  request: (inScene: boolean) => void
}

declare global {
  interface Window {
    __formPage: FormPageRecord
    __r3f?: unknown
  }
}

export const record: FormPageRecord = { frames: [], holds: [], actions: [], status: null, sceneResolved: false, request: () => {} }
window.__formPage = record
