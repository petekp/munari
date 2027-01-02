// Paint light rig — manages the three shared SurfaceLight handles and updates
// leaf CSS custom properties directly on the controls that consume them.

import { useEffect, useMemo, type RefObject } from 'react'
import { createSurfaceLight, type SurfaceLighting } from '@petepetrash/munari/gpu'
import type { StudioSettings } from './paintTypes'

export function usePaintLightRig(appRef: RefObject<HTMLDivElement | null>, studio: StudioSettings) {
  const defaultStudioLight = useMemo(() => createSurfaceLight({ z: 460 }), [])
  const pointerLight = useMemo(() => createSurfaceLight({ follow: 'pointer', z: 480 }), [])
  const studioLight = useMemo(() => createSurfaceLight({ z: 480 }), [])

  useEffect(() => {
    const app = appRef.current
    if (!app) return
    const placeDefaultLight = () => {
      const rect = app.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      defaultStudioLight.set({
        x: rect.left + rect.width * 0.18,
        y: rect.top + rect.height * 0.14,
        z: studio.lampZ,
        size: studio.softbox ? [240, 240] : undefined,
        brightness: 1.05,
      })
    }
    placeDefaultLight()
    const ro = new ResizeObserver(placeDefaultLight)
    ro.observe(app)
    return () => ro.disconnect()
  }, [appRef, defaultStudioLight, studio.lampZ, studio.softbox])

  useEffect(() => {
    pointerLight.set({
      z: studio.lampZ,
      size: studio.softbox ? [240, 240] : undefined,
      brightness: 1.05,
    })
    studioLight.set({
      z: studio.lampZ,
      size: studio.softbox ? [260, 260] : undefined,
      brightness: 1.05,
    })
  }, [pointerLight, studioLight, studio.lampZ, studio.softbox])

  const activeKeyLight =
    studio.lightMode === 'pointer'
      ? pointerLight
      : studio.lightMode === 'drag'
        ? studioLight
        : defaultStudioLight

  useEffect(() => {
    const app = appRef.current
    if (!app) return
    return activeKeyLight.subscribe((pos) => {
      const rect = app.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0 || pos.x === null || pos.y === null) return
      const dx = Math.max(-1, Math.min(1, ((pos.x - rect.left) / rect.width - 0.5) * 2))
      const dy = Math.max(-1, Math.min(1, ((pos.y - rect.top) / rect.height - 0.5) * 2))
      const xPct = ((pos.x - rect.left) / rect.width) * 100
      const yPct = ((pos.y - rect.top) / rect.height) * 100
      // Scope CSS variables to the specific non-Surface leaf readers.
      const targets = app.querySelectorAll<HTMLElement>('.mp-menubar, .mp-canvas-well, .mp-doc-frame')
      for (const el of targets) {
        el.style.setProperty('--mp-light-dx', dx.toFixed(3))
        el.style.setProperty('--mp-light-dy', dy.toFixed(3))
        el.style.setProperty('--mp-light-x-pct', `${xPct.toFixed(1)}%`)
        el.style.setProperty('--mp-light-y-pct', `${yPct.toFixed(1)}%`)
      }
    })
  }, [appRef, activeKeyLight])

  const lighting = useMemo<SurfaceLighting>(() => ({
    key: activeKeyLight,
    rim: { direction: 315, elevation: 18, brightness: 1.0, color: '#fff4e6' },
    panel: studio.reflectedWindow
      ? { direction: 295, elevation: 62, width: 14, height: 48, softness: 0.14, brightness: 0.9 }
      : undefined,
    environmentIntensity: 1.0,
  }), [activeKeyLight, studio.reflectedWindow])

  return { lighting, studioLight }
}
