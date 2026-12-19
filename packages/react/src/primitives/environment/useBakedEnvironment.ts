// useBakedEnvironment — a SurfaceCanvas scene's environment, baked from a
// texture or a scene, kept for the component's life and freed once the
// canvas stops drawing it.
//
// The law: the hook's GPU objects are made in a layout effect and handed
// back in its cleanup, never made during render. Chrome hand made its
// generator and atlas in `useMemo`, and StrictMode's discarded render
// leaked them (marbleHandEnvironment.tsx, before this API). The cleanup
// ends the session a microtask later, so a remount in the same commit,
// StrictMode's second mount among them, keeps the claim, the texture and
// the source: no material builds twice and no source is reported released.
//
// Ownership: environmentSession.ts bakes and lets go; this module maps
// React's lifetime and the canvas's host and loading onto it.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { useLoadingMemberBeforeLoad, type LoadingMember } from '../loading'
import { useSurfaceHostContext } from '../surface/surfaceHostContext'
import { useLatest } from '../useLatest'
import { createEnvironmentSession, type EnvironmentSession, type EnvironmentSettings } from './environmentSession'
import { checkBakeOptions, checkSceneClip, type EnvironmentBakeOptions, type EnvironmentSource } from './environmentSource'

export interface UseBakedEnvironmentOptions extends EnvironmentBakeOptions {
  /**
   * Keep the generator warm and bake again on `markChanged()`, at most
   * `maxBakesPerSecond` (above 0) times a second. Where the browser has a
   * GPU timer, live bakes spend at most a third of wall time as GPU time,
   * so a bake that costs more than a third of the interval lowers the rate.
   * Without `live` the hook bakes once, then frees the generator and stops
   * listening for draws.
   */
  readonly live?: { readonly maxBakesPerSecond: number }
  /**
   * Runs before each bake attempt. Paint a canvas source or move a scene
   * source here. It may run without a bake following, so it must be safe
   * to repeat.
   */
  readonly beforeBake?: () => void
  /** Runs after each submitted bake. An error it throws goes to `onError`; the bake stays. */
  readonly afterBake?: (texture: THREE.Texture) => void
  /**
   * A pipeline that failed to build, a bake that threw, or an error thrown
   * by a callback. A failure does not retry on its own: the next
   * `markChanged()` tries again. Without it the error is reported to the
   * page (`reportError`).
   */
  readonly onError?: (error: Error) => void
  /**
   * Called once for each source the hook stops using, after unmount or a
   * change of source, once no work in flight reads it. A source is the
   * same while its `kind` and its `scene` or `texture` are, so a fresh
   * object literal each render is the same source. Dispose a source the
   * component owns here, not in its own cleanup. It also runs when Suspense
   * or Activity hides the component and when the canvas's renderer or scene
   * changes; the source is used again if the component shows again, which
   * three's `dispose()` allows: it frees GPU memory, and three uploads the
   * object again at its next use.
   */
  readonly onSourceReleased?: (source: EnvironmentSource) => void
}

export interface BakedEnvironmentControl {
  /**
   * The source's content changed: bake again. Live, it is paced by
   * `maxBakesPerSecond` and wakes a demand canvas. Without `live`, it runs
   * one more one-time bake; calls while one runs coalesce. Safe to call
   * from a frame callback or a subscription; it never renders React.
   */
  markChanged(): void
}

function checkLive(live: UseBakedEnvironmentOptions['live']): number | null {
  if (!live) return null
  const rate = live.maxBakesPerSecond
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError(`useBakedEnvironment: live.maxBakesPerSecond must be a finite number above 0, not ${rate}.`)
  return rate
}

/**
 * Inside `SurfaceCanvas` only; throws elsewhere, and throws `RangeError`
 * during render for an option out of range. Bakes the source into the
 * canvas scene's `environment`, joins the nearest unloaded `<Loading>`,
 * and frees the GPU memory once the canvas stops drawing it. Without a
 * `<Loading>` boundary, frames drawn before the first bake can reflect
 * black. A live hook bakes before the first draw of the scene with R3F's
 * default camera in each frame, so a custom camera must be the default.
 * A change to the source or `blurRadians` bakes again into the same
 * texture; a change to `live` paces later bakes without baking; a change
 * to `faceSize`, or between a scene and a texture source, makes a new
 * texture. Moving `position`, `near` or `far` takes effect at the next
 * bake, so call `markChanged()` after moving them. A texture whose image
 * is not loaded yet bakes at the first draw after it loads; on a demand
 * canvas, call `markChanged()` when it loads. The result is stable for the
 * component's life.
 */
export function useBakedEnvironment(source: EnvironmentSource, options: UseBakedEnvironmentOptions = {}): BakedEnvironmentControl {
  const { faceSize, blurRadians } = checkBakeOptions(options)
  const maxBakesPerSecond = checkLive(options.live)
  checkSceneClip(source)
  const host = useSurfaceHostContext()
  if (!host) throw new Error('[munari] useBakedEnvironment works only inside SurfaceCanvas. On another canvas, use bakeEnvironment.')
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const get = useThree((state) => state.get)
  const settings: EnvironmentSettings = { source, faceSize, blurRadians, maxBakesPerSecond }
  const latestSettings = useLatest(settings)
  const callbacks = useLatest(options)
  const sessionRef = useRef<EnvironmentSession | null>(null)

  const member = useMemo<LoadingMember>(() => ({
    kind: 'environment',
    label: null,
    read: () => (sessionRef.current?.loaded ? { status: 'done' } : { status: 'waiting', waitingFor: 'presentation' }),
  }), [])
  const loadingChanged = useLoadingMemberBeforeLoad(member)

  useLayoutEffect(() => {
    if (!(gl instanceof WebGPURenderer)) throw new Error('[munari] useBakedEnvironment needs the SurfaceCanvas WebGPURenderer')
    if (!(scene instanceof THREE.Scene)) throw new Error('[munari] useBakedEnvironment needs the canvas scene to be a THREE.Scene')
    let session = sessionRef.current
    session?.keep()
    // A subtree Suspense hid and showed again ran this cleanup in an earlier task, and that session ended.
    if (session && (session.ended || session.renderer !== gl || session.scene !== scene)) {
      session.end()
      session = null
    }
    session ??= createEnvironmentSession({
      renderer: gl,
      scene,
      defaultCamera: () => get().camera,
      requestFrame: () => get().invalidate(),
      callbacks: () => callbacks.current,
      loadingChanged,
    }, latestSettings.current)
    sessionRef.current = session
    session.attach(host)
    loadingChanged()
    const kept = session
    return () => kept.endSoon()
  }, [gl, scene, host, get, callbacks, latestSettings, loadingChanged])

  // Every commit, so a new position, near or far reaches the next bake;
  // the session bakes only for what changes the result.
  useLayoutEffect(() => {
    sessionRef.current?.configure(latestSettings.current)
  })

  const [control] = useState<BakedEnvironmentControl>(() => ({
    markChanged: () => sessionRef.current?.markChanged(),
  }))
  return control
}
