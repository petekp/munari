// SurfaceHostBridge — the renderer half of a root SurfaceCanvas's host,
// mounted inside R3F's Canvas.
//
// The laws it keeps (the shared-Canvas warm-up law, counted claims, the
// renderer pipeline and loss) are stated in SurfaceCanvas.tsx.
//
// Ownership: SurfaceCanvas creates the renderer and the host and recovers
// from loss. This bridge owns what needs R3F's provider: the runtime on the
// host, frameloop promotion, the per-frame tick and the render wrapper.

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { addAfterEffect, useStore, useThree, type CanvasProps } from '@react-three/fiber'
import { NoToneMapping, type Camera, type Object3D } from 'three'
import { DirectRenderPipeline, WebGPURenderer } from 'three/webgpu'
import { onPressLost } from '@munari/core'
import type { SurfaceHost } from './surfaceHostRegistry'
import { useSurfaceCanvasDensity } from './surfacePixelDensity'
import { useCanvasFrame } from '../canvasFrame'
import { libraryFrame, runsAppFrames } from '../libraryFrame'
import { measureCameraViewport } from './canvasCameraViewport'
import { useLatest } from '../useLatest'
import { settleFrameloop } from './settleFrameloop'
import { GLSL_SCAN_INTERVAL_MS, reportGlslInScene } from './glslMaterial'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { createSurfaceCompiler, installSurfaceCompiler, type SurfaceCompiler } from './surfaceCompile'
import { inBakeScope } from './surfaceBakeScope'
import type { CanvasDrawReport } from './surfaceCanvasLoading'
import { drawsInView, notePlaceRead, scrollCarries, scrolledOver, takePlaceRead, type Box } from './canvasScroll'
import { renderWithObservedClear } from './surfaceObservedClear'
import { authoredMaterials, withholdMeshLandings } from './surfaceMeshLanding'
import { createPointerLook, type PointerLook } from './surfacePointerLook'
import { dropUndrawnHits } from './undrawnHits'

/**
 * The renderer half of the host, mounted inside the Canvas.
 *
 * Everything that needs `gl`, `invalidate`, or `setFrameloop` lives here
 * because those exist only under R3F's provider. The bridge installs the
 * runtime on the registry entry and clears it on unmount, which is what
 * makes a registration that outlives its Canvas harmless rather than a
 * null dereference in someone else's frame loop.
 */
export function SurfaceHostBridge({
  host,
  frameloop,
  onRendererLost,
  onDisplayScale,
  displaySized,
  drawReport,
}: {
  host: SurfaceHost
  frameloop: NonNullable<CanvasProps['frameloop']>
  onRendererLost: () => void
  onDisplayScale: (scale: number) => void
  displaySized:boolean
  drawReport: CanvasDrawReport
}) {
  const gl = useThree((s) => s.gl)
  const invalidate = useThree((s) => s.invalidate)
  const get = useThree((s) => s.get)
  const store = useStore()
  // The caller's idle mode, captured so a promotion can be undone exactly.
  const idleModeRef = useLatest(frameloop)
  const canvasPixelRatio = useThree((s) => s.viewport.dpr)
  const inView = useRef({ missed: false })
  const drawWhenSeen = useCallback((changed: (canvasBox: Box) => boolean) => {
    if (drawsInView(inView.current, gl.domElement.getBoundingClientRect(), changed)) invalidate()
  }, [gl, invalidate])
  // What a frame placed by the canvas's place in the window, such as a light,
  // is stale once the canvas moves. The scroll and the placement watch both
  // report one move, so each place of the canvas is judged once.
  const judgedAt = useRef<Box | null>(null)
  const placeIsStale = useCallback((canvasBox: Box) => {
    const last = judgedAt.current
    judgedAt.current = canvasBox
    const hasMoved = last?.left !== canvasBox.left || last.top !== canvasBox.top
    return hasMoved && takePlaceRead(gl.domElement)
  }, [gl])
  const look = useRef<PointerLook | null>(null)
  const requestLook = useCallback(() => look.current?.request(), [])
  useEffect(() => {
    const opened = createPointerLook(() => host.objects(), get)
    look.current = opened
    return () => {
      look.current = null
      opened.dispose()
    }
  }, [host, gl, get])
  // A canvas that the page moves can bring a card under a still mouse and draw nothing.
  const onPlacement = useCallback(() => {
    requestLook()
    drawWhenSeen(placeIsStale)
  }, [requestLook, drawWhenSeen, placeIsStale])
  // The rule for a scroll (decisions.md #153), as gpuEngine.ts keeps it on /gpu.
  useEffect(() => {
    const onScroll = ({ target }: Event) => {
      if (host.ticks().length === 0) return
      drawWhenSeen((canvasBox) => {
        const mayHaveMoved = scrollCarries(target, gl.domElement) || scrolledOver(target, canvasBox)
        if (!mayHaveMoved) return false
        const isStale = placeIsStale(canvasBox)
        return host.placedMoved() || isStale || runsAppFrames(get())
      })
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', onScroll, { capture: true })
  }, [host, gl, get, drawWhenSeen, placeIsStale])
  useSurfaceCanvasDensity(gl.domElement, canvasPixelRatio, displaySized, onDisplayScale, onPlacement)

  // The meshes and the pointer gate cancel their own lost presses.
  useEffect(() => onPressLost(() => {}, document, gl.domElement), [gl])

  useEffect(() => dropUndrawnHits(store), [store])

  useEffect(() => {
    const runtime = {
      canvas: gl.domElement,
      invalidate: () => invalidate(),
      placeChanged: () => drawWhenSeen(() => true),
      viewport: () => {
        const { camera, gl } = get()
        notePlaceRead(gl.domElement)
        return measureCameraViewport(gl.domElement, camera, gl.getPixelRatio())
      },
      setBusy: (busy: boolean) => {
        // Demoting an 'always' Canvas would silently stop a scene the
        // caller asked to run continuously, so idle returns the caller's mode.
        settleFrameloop(get(), busy ? 'always' : idleModeRef.current)
      },
    }
    // First Canvas to arrive keeps the id. A second one under the same id
    // is the duplicate-id fault, reported by the registry; installing over
    // the first would send every invalidate to the impostor and leave the
    // Canvas the Surfaces actually draw in asleep — a scene that stops
    // updating with nothing on screen saying why.
    const owned = host.runtime === null
    if (owned) {
      host.setRuntime(runtime)
      // A host that already has claims when its renderer arrives — a page
      // tree that committed first — is promoted now rather than at the next
      // claim, which may never come.
      if (host.workClaims() > 0) runtime.setBusy(true)
      invalidate()
    }
    return () => {
      // Identity-checked: a remount installs the replacement before this
      // cleanup runs, and clearing it here would leave a live Canvas with
      // no way to be invalidated.
      if (host.runtime === runtime) host.setRuntime(null)
    }
  }, [host, invalidate, get, gl, idleModeRef, drawWhenSeen])

  useEffect(() => {
    settleFrameloop(get(), host.workClaims() > 0 ? 'always' : frameloop)
  }, [host, frameloop, get])

  const watchDroppedTail = useRef<((dropped: number) => void) | null>(null)
  useEffect(() => {
    if (isDevelopmentRuntime()) import('./surfaceCanvasDiagnostics').then((diagnostics) => { watchDroppedTail.current = diagnostics.createDroppedTailWatch() }).catch(reportError)
  }, [])

  // One frame callback for every Surface on this host. It runs at the
  // default priority, so capture and the handoff both run before the
  // render, and a paint uploaded this frame is drawn this frame.
  useCanvasFrame(libraryFrame((_, delta) => {
    // Discard unfinished tail deferrals from the previous frame at frame start,
    // since a post-processed frame's final presenting draw is only known as it runs.
    watchDroppedTail.current?.(host.deferredPresentations())
    host.discardFrameTail()
    inView.current.missed = false
    const dtMs = delta * 1000
    for (const tick of host.ticks()) {
      try {
        tick(dtMs)
      } catch (error) {
        queueMicrotask(() => globalThis.reportError(error))
      }
    }
    // Re-request the next frame inside this one so an R3F re-render re-applying
    // `frameloop="demand"` cannot stall an active crossing mid-phase.
    if (host.workClaims() > 0) invalidate()
  }))

  // Pipeline builds start in the draw of the scene that holds their
  // objects, under that draw's target and output state, and every object
  // whose pipelines are not built is held back from it (surfaceCompile.ts).
  // The compiler lives as long as the renderer: its looks, builds and queues
  // are what a release waits on, and the host can change on a live renderer
  // when a page's Surfaces registered first (SurfaceCanvas.tsx). It is
  // installed in a layout effect, before the canvas's children's, so a child
  // that asks for it in its own layout effect finds it.
  const compilerRef = useRef<SurfaceCompiler | null>(null)
  const invalidateLatest = useLatest(invalidate)
  useLayoutEffect(() => {
    if (!(gl instanceof WebGPURenderer)) throw new Error('[munari] SurfaceCanvas needs its own WebGPURenderer')
    const compiler = createSurfaceCompiler(gl, () => invalidateLatest.current())
    compilerRef.current = compiler
    const uninstall = installSurfaceCompiler(gl, compiler)
    // R3F runs after-effects once per loop iteration, after every root's draw.
    const stopFrameEnds = addAfterEffect(() => compiler.frameEnded())
    return () => {
      stopFrameEnds()
      compilerRef.current = null
      uninstall()
    }
  }, [gl, invalidateLatest])

  // Preparation must precede the actual draw. Clears retire a target's evidence;
  // its output association belongs to the compositor's final mesh.
  useEffect(() => {
    const compiler = compilerRef.current
    if (!(gl instanceof WebGPURenderer) || !compiler) throw new Error('[munari] SurfaceCanvas needs its own WebGPURenderer')
    const original = gl.render.bind(gl)
    const originalClear = gl.clear.bind(gl)
    const clear: typeof gl.clear = (color = true, depth = true, stencil = true) => {
      if (inBakeScope(gl)) return originalClear(color, depth, stencil)
      const target = gl.getRenderTarget()
      if (color && target) host.discardTargetPresentations(target)
      return originalClear(color, depth, stencil)
    }
    gl.clear = clear
    const pipeline = new DirectRenderPipeline(gl)
    // The pipeline's own render() calls gl.render; that inner call draws.
    let piping = false
    let nestedRenders = 0
    let notifying = false
    let warnedToneMapping = false
    let lastGlslScan = -Infinity
    const holdAndLand = (scene: Object3D, camera: Camera) => {
      const authored = authoredMaterials(host.landings())
      const restore = compiler.hold(scene, camera)
      withholdMeshLandings(host.landings(), host.pageHolds(), scene, camera, gl.domElement, performance.now(), authored)
      return restore
    }
    const render: typeof gl.render = (scene, camera) => {
      if (piping) {
        // Only the canvas scene's own draw is held. A render nested in it,
        // such as the PMREM bake three runs from a material's updateBefore,
        // draws into a target; held, it replaced the record of the scene the
        // canvas draw is held against, and three's render list emptied under
        // the outer draw (workspace, 2026-11-26).
        let restore = () => {}
        if (nestedRenders === 0) restore = holdAndLand(scene, camera)
        else compiler.start(scene, camera)
        nestedRenders++
        try {
          return renderWithObservedClear(host, gl, original, scene, camera)
        } finally {
          nestedRenders--
          restore()
        }
      }
      if (isDevelopmentRuntime() && performance.now() - lastGlslScan > GLSL_SCAN_INTERVAL_MS) {
        lastGlslScan = performance.now()
        reportGlslInScene(scene)
      }
      if (gl.toneMapping !== NoToneMapping && !warnedToneMapping && isDevelopmentRuntime()) {
        warnedToneMapping = true
        import('./surfaceCanvasDiagnostics').then((diagnostics) => diagnostics.reportToneMapping()).catch(reportError)
      }
      const ownsPreparation = !notifying
      const automatic = scene.matrixWorldAutoUpdate
      let releaseRaster: (()=>void)|null = null
      let replacedSceneUpdate=false
      if(ownsPreparation)notifying=true
      try {
        if (ownsPreparation && (host.hasBeforeDraw() || host.hasRaster())) {
          if (automatic) scene.updateMatrixWorld()
          if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld()
          releaseRaster=host.prepareRaster(scene,camera,gl.getRenderTarget())
          if(host.hasBeforeDraw())host.beforeDraw(scene,camera,gl.getRenderTarget())
          // Without companion mutations, Three's pending traversal would repeat ours.
          // With them, retain its update so their new transforms reach this draw.
          else {scene.matrixWorldAutoUpdate=false;replacedSceneUpdate=true}
        }
        const target = gl.getRenderTarget()
        if (target === null) {
          piping = true
          try { compiler.draw(() => pipeline.render(scene, camera)) } finally { piping = false }
          drawReport.drew(compiler.holding())
          requestLook()
        } else {
          compiler.start(scene, camera)
          renderWithObservedClear(host, gl, original, scene, camera)
        }
      } finally {
        if(ownsPreparation){if(replacedSceneUpdate)scene.matrixWorldAutoUpdate=automatic;releaseRaster?.();notifying=false}
      }
    }
    gl.render = (scene, camera) => inBakeScope(gl) ? original(scene, camera) : render(scene, camera)

    return () => {
      gl.render = original
      if (gl.clear === clear) gl.clear = originalClear
      pipeline.dispose()
      // A renderer going away ends the frame with nothing on screen, so
      // whatever deferred to this tail is discarded rather than proven.
      host.discardFrameTail()
    }
  }, [gl, host, drawReport, requestLook])

  // Three reports a lost WebGPU device and a lost WebGL 2 context through
  // `onDeviceLost`, and that renderer draws nothing again: it has no restore
  // path on either backend. Reason "destroyed" is the renderer's own
  // dispose, which Three does not report.
  useEffect(() => {
    if (!(gl instanceof WebGPURenderer)) return
    // This bridge mounts only once its renderer exists, so a replacement's
    // mount is the end of the previous renderer's loss.
    host.setRendererLost(false)
    const report = gl.onDeviceLost
    gl.onDeviceLost = (info) => {
      report.call(gl, info)
      // Nothing on this canvas will reach the screen again, so the
      // deferrals of the frame that died are void.
      host.discardFrameTail()
      host.setRendererLost(true)
      // The canvas can keep compositing its last frame over the page HTML.
      gl.domElement.style.visibility = 'hidden'
      onRendererLost()
    }
    return () => {
      gl.onDeviceLost = report
    }
  }, [gl, host, onRendererLost])

  return null
}
