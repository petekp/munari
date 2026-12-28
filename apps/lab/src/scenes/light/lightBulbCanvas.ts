// Bulb canvas — the light's bulb, drawn by its own renderer, alpha over the
// page. Losing it leaves the shadows running and shows the plain ink mark
// instead.
//
// Ownership: LightLamp owns the light's position and the shadow canvas, and
// reads this pass (`state.bulb`) to decide when its opening is complete. This
// hook fills and clears that pass.

import { useEffect, type RefObject } from 'react'
import * as THREE from 'three'
import { DirectRenderPipeline, WebGPURenderer } from 'three/webgpu'
import { takeRendererFrames, waitForDrawPipelines, type BakedEnvironment } from '@petepetrash/munari/advanced'
import { createLightBulb, type LightBulb } from './lightBulb'
import { createLampBackdrop, type LampBackdrop } from './lightLampBackdrop'
import { createLampViewportUpdater, watchLampViewport } from './lightLampViewport'
import type { LightFlyerStore } from './lightFlyer'
import type { createLightState } from './lightLampState'
import type { RendererReplacement } from '../../lib/rendererReplacement'
import { bakeRoomEnvironment } from '../../lib/roomEnvironment'

interface LightBulbCanvasOptions {
  bulbHost: RefObject<HTMLDivElement | null>
  pageRef: RefObject<HTMLDivElement | null>
  degraded: boolean
  effectsEnabled: boolean
  state: ReturnType<typeof createLightState>
  redraw: () => void
  flyer: LightFlyerStore
  generation: RendererReplacement['generation']
  lost: RendererReplacement['lost']
  setBulbless: (bulbless: boolean) => void
}

export function useLightBulbCanvas({ bulbHost, pageRef, degraded, effectsEnabled, state, redraw, flyer, generation, lost, setBulbless }: LightBulbCanvasOptions): void {
  useEffect(() => {
    const box = bulbHost.current
    const page = pageRef.current
    if (!box || !page || degraded || !effectsEnabled) return
    const pass = state.bulb
    // A bulb that cannot start leaves the opening, and the drift loop, to the
    // shadows: the redraw reaches LightLamp's opening check, which accepts a
    // failed bulb. Reporting the page native from here took the shadows, the
    // headline and the controls down with the bulb.
    pass.failed = false
    const fail = () => {
      pass.failed = true
      setBulbless(true)
      redraw()
    }
    const canvas = document.createElement('canvas')
    canvas.className = 'light-canvas'
    box.append(canvas)
    let renderer: WebGPURenderer
    try {
      renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, depth: true })
    } catch {
      canvas.remove()
      fail()
      return
    }
    renderer.setClearColor(0x000000, 0)
    // Renderer tone mapping stays off; the socket and cord apply their own
    // ACES (lightBulb.ts, decisions.md #69).
    renderer.outputColorSpace = THREE.SRGBColorSpace
    // Converts each fragment as it lands on the canvas, as WebGL did (decisions.md #72).
    const pipeline = new DirectRenderPipeline(renderer)
    let environment: BakedEnvironment | null = null
    let backdrop: LampBackdrop | null = null
    let bulb: LightBulb | null = null
    let stopViewport = () => {}
    // A lost device or context never draws again on either backend.
    let cancelled = false
    const report = renderer.onDeviceLost
    renderer.onDeviceLost = (info) => {
      report.call(renderer, info)
      if (cancelled) return
      setBulbless(true)
      lost(generation)
    }
    const init = renderer.init()
    const startup = init.then(
      () => {
        if (cancelled) return
        return bakeRoomEnvironment(renderer)
      },
      () => {
        if (cancelled) return
        canvas.remove()
        fail()
      },
    ).then((room) => {
      if (!room) return
      if (cancelled) { room.dispose(); return }
      environment = room
      pass.scene.environment = environment.texture
      backdrop = createLampBackdrop(renderer, page, redraw, flyer)
      pass.backdrop = backdrop
      bulb = createLightBulb(backdrop, renderer.coordinateSystem)
      pass.scene.add(bulb.group)
      pass.bulb = bulb
      pass.renderer = renderer
      pass.pipeline = pipeline
      pass.frames = takeRendererFrames(renderer)
      pass.wait = waitForDrawPipelines(renderer, () => redraw())
      pass.drew = false
      pass.lastFrame = 0
      pass.updateViewport = createLampViewportUpdater(renderer,pass.camera,page)
      pass.updateViewport()
      stopViewport = watchLampViewport(redraw)
      setBulbless(false)
      redraw()
    }).catch(() => {
      if (cancelled) return
      // A failure after the pass was wired left the lamp drawing the bulb into
      // a removed canvas, and the started renderer held its device until unmount.
      release()
      fail()
    })

    let released = false
    function release() {
      if (released) return
      released = true
      if (bulb) pass.scene.remove(bulb.group)
      pass.scene.environment = null
      environment?.dispose()
      bulb?.dispose()
      backdrop?.dispose()
      stopViewport()
      pass.updateViewport = null
      pass.backdrop = null
      pass.bulb = null
      pass.renderer = null
      pass.pipeline = null
      pass.frames?.release()
      pass.frames = null
      pass.wait?.dispose()
      pass.wait = null
      pipeline.dispose()
      // The same mid-init disposal guard as the shadow renderer's (LightLamp.tsx),
      // held until the room bake settles: disposed mid-bake, the renderer was
      // gone before the bake's last render.
      void init.then(() => startup).then(() => { void renderer.dispose() }, () => {})
      canvas.remove()
    }

    return () => {
      cancelled = true
      renderer.onDeviceLost = report
      release()
    }
  }, [state, degraded, pageRef, bulbHost, redraw, effectsEnabled, flyer, generation, lost, setBulbless])
}
