// The source host — one part's live DOM, from React content to a texture.
//
// The law: the source never exists without its content. The capture
// container is created and FILLED in the same commit that arms the capture
// pipeline, because Chrome will happily paint a bare container in the gap
// between the two — and that paint is a blank card (it wore the lab's opaque
// `.ui-root` background then) which fires the readiness receipts, since a receipt
// certifies pixels and not the RIGHT pixels. On a warm remount the gap is
// several composited frames wide: the crossing-flash gate photographed six
// white cards over the logo, 2026-08-13.
//
// Retained Surface.HTML supplies an adopted container; SceneSurface.HTML
// supplies React content through a portal. That portal keeps the source in
// one reconciler, so providers above SurfaceCanvas still reach scene content.
// Canvas-side content is portaled outward through the host because the R3F
// reconciler cannot render react-dom nodes. A source
// update registers its replacement before releasing the old entry. The
// cleanup-first order removed the focused control for one commit on
// 2026-08-18, so every focus attempt fell back to `<body>`.
//
// Ownership: this component owns the container, the runtime's lifetime, and
// the frame registration. It owns no mesh and no material.

import { use, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  captureEngine,
  guardPointerCapture,
  warnOutlineOutside,
  type SurfaceChrome,
  type SurfacePartId,
} from '@munari/core'
import { useSurfaceDevicePixelRatio } from './surfaceDevicePixelRatio'
import { useLatest } from '../useLatest'
import { applyScrollOffsets, readScrollOffsets, type ScrollOffsets } from '../retainedMove'
import { transferSurfaceFocus } from './surfaceFocus'
import { SurfaceFinishContext } from './surfaceFinish'
import { useHeldByValue } from './useHeldByValue'
import { partDrawsPad, partPresented, subscribePadDrawers } from './surfacePadDraw'
import { trackParkedPointer } from './surfacePointerOwnership'
import {
  SurfaceHandleContext,
  SurfacePartContext,
  sourceContentKey,
  type SurfacePartValue,
  type SurfaceRootValue,
} from './surfaceContext'
import {
  createSurfaceSourceRuntime,
  type SurfaceResolution,
  type SurfaceSize,
  type SurfaceSourceRuntime,
} from './surfaceSourceRuntime'
import { surfaceChromeElement } from './surfaceChromeElement'
import { markSourceRoot } from './surfaceElementParts'
import {
  SurfaceOutwardContent,
  createSurfaceOutwardContentStore,
} from './surfaceOutwardContent'

/** The Surface this container captures for, when it was given a name. */
const SURFACE_NAME_ATTRIBUTE = 'data-munari-surface'
/** Which part of a multi-part Surface this container is. */
const SURFACE_PART_ATTRIBUTE = 'data-munari-part'

const DEFAULT_SIZE: SurfaceSize = [640, 480]
let sourceHostSequence = 0

export interface SurfaceSourceHostProps {
  root: SurfaceRootValue
  id: SurfacePartId
  /** React content to render into a Munari-owned container. */
  source?: React.ReactNode
  /** A detached element Munari takes ownership of instead. */
  adopt?: HTMLElement
  /** Authored source size. Without one the DOM presentation measures it. */
  size?: SurfaceSize
  resolution?: SurfaceResolution
  live?: boolean
  onChrome?: (chrome: SurfaceChrome) => void
  chromeElement?: () => HTMLElement
  pageContent?: () => HTMLElement | null
  refreshContent?: () => void
  /** Takes back content lent into `adopt`, before the source is disposed. */
  releaseContent?: () => void
  children?: React.ReactNode
}

export function SurfaceSourceHost({
  root,
  id,
  source,
  adopt,
  size,
  resolution = 'auto',
  live = false,
  onChrome,
  chromeElement,
  pageContent,
  refreshContent,
  releaseContent,
  children,
}: SurfaceSourceHostProps) {
  const [sourceHostId] = useState(() => `source-${sourceHostSequence++}`)
  const [runtime, setRuntime] = useState<SurfaceSourceRuntime | null>(null)
  // Published with the part, not read off the runtime by its readers: the
  // chrome is measured after the first paint, and a presenter that read it
  // during its own render kept what it saw before. Under radius="auto" a
  // finish whose code loaded late drew square corners (m2, 2026-11-26).
  const [measuredChrome, setMeasuredChrome] = useState<{ readonly runtime: SurfaceSourceRuntime; readonly chrome: SurfaceChrome } | null>(null)
  const chrome = measuredChrome?.runtime === runtime ? measuredChrome.chrome : null
  // Read off the engine this part's source was built with, which a later
  // `setCaptureEngine` does not change. Until the source exists, the
  // installed engine answers, so a live part that mounts mid-flight does not
  // join the hold for one commit.
  const [runtimeFollowsLive, setRuntimeFollowsLive] = useState(() => captureEngine().honorsSurfaceLive)
  const effectiveLive = live && runtimeFollowsLive
  const [pageRoot, setPageRoot] = useState<HTMLElement | null>(null)
  const outwardContent = useMemo(createSurfaceOutwardContentStore, [])
  const store = root.store
  const handleValue = useMemo(() => ({ handle: store.handle, store }), [store])
  const [measured, setMeasured] = useState<SurfaceSize | null>(null)
  const onChromeRef = useLatest(onChrome)
  const chromeElementRef = useLatest(chromeElement)
  const refreshContentRef = useLatest(refreshContent)
  const releaseContentRef = useLatest(releaseContent)
  const hostRef = useLatest(root.host)

  // Authored size wins; a DOM presentation measures the rest. The default
  // exists so a resident Surface with neither still has a real box to paint
  // in — a container measuring zero draws an empty rectangle, with clean
  // paints and no error anywhere (docs/platform.md).
  const effectiveSize: SurfaceSize = size ?? measured ?? DEFAULT_SIZE

  // The container is built HERE, per source lifetime, not hoisted into a
  // memo. A hoisted node outlives a teardown, and the parked canvas that
  // owned it is gone by the time the next mount hands it over — adoption
  // refuses a parented node, so the remount throws inside r3f's CanvasImpl
  // and takes the renderer with it.
  const [container] = useState<HTMLElement | null>(() =>
    adopt ? null : createCaptureContainer(),
  )
  const captureRoot = adopt ?? container

  const reportMeasured = root.reportMeasuredSize
  useEffect(() => {
    reportMeasured(id, measured)
  }, [reportMeasured, id, measured])

  // The container says which Surface and which part it captures for. A page
  // holds many parked containers and they are otherwise indistinguishable,
  // so a probe — or a developer in the elements panel — has no way to tell
  // one panel's source from another's.
  const surfaceName = root.name
  useLayoutEffect(() => {
    if (!captureRoot) return
    if (surfaceName !== undefined) captureRoot.setAttribute(SURFACE_NAME_ATTRIBUTE, surfaceName)
    captureRoot.setAttribute(SURFACE_PART_ATTRIBUTE, String(id))
  }, [captureRoot, surfaceName, id])

  // Everything the creation effect reads but must not re-run for.
  const idRef = useLatest(id)
  const sizeRef = useLatest(effectiveSize)
  const resolutionRef = useLatest(resolution)
  const liveRef = useLatest(live)
  // Disposing takes the root out of the page, so a remount that adopts the
  // same root again (StrictMode's second mount) would show every scroller in
  // it at the top. The offsets are read before disposal and put back once
  // the new source has adopted the root.
  const carried = useRef<{ root: HTMLElement; scrolls: ScrollOffsets } | null>(null)

  // Creating the source is a TEARDOWN: it destroys the live DOM subtree and
  // everything alive in it — focus, form values, selection, scroll. So the
  // dependency list is one entry wide on purpose. Size, resolution,
  // and liveness are all handled in place below; a prop
  // belongs here only if changing it means "this is different content now",
  // which for a source is only the identity of the element being captured.
  useLayoutEffect(() => {
    if (!captureRoot || !store.getState().supported) return
    let created: SurfaceSourceRuntime
    const followsLive = captureEngine().honorsSurfaceLive
    const reportShown = () => {
      const view = hostRef.current?.runtime?.canvas
      if (view && !store.holdsPage()) created.shownOn(view)
    }
    const chromeElement = () => chromeElementRef.current?.() ?? surfaceChromeElement(captureRoot, adopt !== undefined)
    try {
      created = createSurfaceSourceRuntime({
        label: root.name,
        content: captureRoot,
        size: sizeRef.current,
        resolution: resolutionRef.current,
        live: liveRef.current && followsLive,
        pixelRatio: window.devicePixelRatio,
        onError: (error) => root.store.reportError(error),
        onChrome: (chrome) => {
          setMeasuredChrome({ runtime: created, chrome })
          onChromeRef.current?.(chrome)
        },
        onUploaded: reportShown,
        chromeElement,
        drawsPad: (chrome) => {
          const drawn = partDrawsPad(store, idRef.current, chrome)
          if (process.env.NODE_ENV !== 'production' && !drawn && partPresented(store, idRef.current)) {
            warnOutlineOutside(chromeElement())
          }
          return drawn
        },
      })
    } catch (error) {
      // A browser without the trial is a first-class answer, not a crash:
      // the DOM presentation stays visible and `presented` never leaves
      // `page`. Throwing here would unmount the whole R3F tree instead.
      root.store.reportError(error instanceof Error ? error : new Error(String(error)))
      return
    }
    // From creation, not from the commit that publishes the runtime: a
    // Surface.Mesh can declare its draw between the two, before a
    // rasterizing engine starts its first capture.
    const stopPads = subscribePadDrawers(store, created.refreshPad)
    // A warm-up uploads while the page still shows the content.
    const stopReporting = store.subscribeHold(reportShown)
    trackParkedPointer(created.source)
    if (carried.current?.root === captureRoot) applyScrollOffsets(carried.current.scrolls)
    carried.current = null
    setRuntime(created)
    setRuntimeFollowsLive(followsLive)
    // The source was replaced: every presenter's proof is void and readiness
    // starts a new lifetime, but the presenters themselves remain.
    root.store.replaceSource(id)

    return () => {
      stopPads()
      stopReporting()
      carried.current = { root: captureRoot, scrolls: readScrollOffsets(captureRoot) }
      setRuntime((current) => (current === created ? null : current))
      // Disposal removes the host from the document, and a focused element
      // removed with it loses focus and selection for good. Lent content goes
      // home first, by a move that keeps them (decisions.md #61).
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a useLatest callback, not a node: cleanup must call the current one
      releaseContentRef.current?.()
      created.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureRoot])
  useLayoutEffect(() => {
    runtime?.refreshPad()
  }, [runtime, id])

  // Before paint, not after. `drawElementImage` rasterizes the host at its
  // own layout box, so the declared size IS the size of the next capture.
  // From a passive effect a resize reaches the DOM one paint too late and
  // every capture during a drag is one step behind the geometry it is
  // stretched over — the controls on a panel's face slide against the
  // hardware standing on them.
  const [sourceWidth, sourceHeight] = effectiveSize
  useLayoutEffect(() => {
    if (captureRoot) {
      captureRoot.style.width = `${sourceWidth}px`
      captureRoot.style.height = `${sourceHeight}px`
    }
    runtime?.setSize([sourceWidth, sourceHeight])
  }, [captureRoot, runtime, sourceWidth, sourceHeight])
  useEffect(() => {
    runtime?.setResolution(resolution)
  }, [runtime, resolution])
  useEffect(() => {
    runtime?.setLive(effectiveLive)
  }, [runtime, effectiveLive])

  useLayoutEffect(() => {
    if (!runtime) return
    return store.subscribeRefresh(() => {
      refreshContentRef.current?.()
      runtime.repaint()
    })
  }, [store, runtime, refreshContentRef])

  // Capture advances from the host's single frame callback. A demand Canvas
  // is held awake only while the source actually has work — a settling box,
  // a fresh paint, a trailing upload — which is what keeps thirty-three
  // quiescent panels at zero paints per second.
  const nativeDpr=useSurfaceDevicePixelRatio()
  useLayoutEffect(()=>runtime?.setPixelRatio(nativeDpr),[runtime,nativeDpr])
  const host = root.host
  useEffect(() => {
    if (!host || !runtime) return
    let claim: (() => void) | null = null
    const wake = () => {
      if (!claim) claim = host.claimWork()
      host.invalidate()
    }
    const unsubscribePaint = runtime.subscribePaint(wake)
    const unsubscribeRetouches = runtime.source.retouches?.subscribe(wake)
    const release = host.registerTick(() => {
      const working = runtime.frame()
      if (working) {
        if (!claim) claim = host.claimWork()
        host.invalidate()
      } else if (claim) {
        claim()
        claim = null
      }
    })
    return () => {
      unsubscribePaint()
      unsubscribeRetouches?.()
      release()
      claim?.()
    }
  }, [host, runtime])

  const part = useMemo<SurfacePartValue>(
    () => ({
      id,
      runtime,
      size: [sourceWidth, sourceHeight],
      captureRoot,
      pageRoot,
      pageContent,
      source,
      setPageRoot,
      setMeasuredSize: setMeasured,
      chrome,
    }),
    [id, runtime, sourceWidth, sourceHeight, captureRoot, pageRoot, pageContent, source, chrome],
  )

  // Focus follows the hold in the same task that moves it, so the `inert`
  // blur never lands on the body (surfaceFocus.ts).
  useLayoutEffect(() => {
    if (!pageRoot || !captureRoot) return
    let held = store.holdsPage()
    return store.subscribeHold(() => {
      const next = store.holdsPage()
      if (next === held) return
      held = next
      transferSurfaceFocus(next ? captureRoot : pageRoot, next ? pageRoot : captureRoot)
    })
  }, [pageRoot, captureRoot, store])

  // Declared parts are the all-or-none set the store's gates read. Declared
  // here because both roads lead through this component: the single-source
  // root and <Surface.Part> each render one source host per part. A layout
  // effect, like the presenter's registration in Surface.Mesh, so a part
  // removed or renamed with its mesh leaves both ledgers in the same task.
  useLayoutEffect(() => store.expectPart(id), [store, id])

  // Published to the STORE as well as the context. A presenter reached
  // through separated wiring holds only the handle — it has no ancestor
  // that ever saw this source, so context alone would leave it blank.
  const finish = useHeldByValue(use(SurfaceFinishContext))
  const { edgeLight } = root
  //
  // A new publication lands before the one it replaces retires, so a held
  // part keeps the pause it took at the lift. Retiring first released the
  // hold and took it again, pausing motion that started in the scene: a
  // transition that moved the chrome stopped 33 ms in and never ended
  // (m2, 2026-12-11; decisions.md #66).
  const retirePublication = useRef<(() => void) | null>(null)
  useEffect(() => {
    const retire = store.publishPart(id, {
      id,
      runtime,
      live: effectiveLive,
      size: [sourceWidth, sourceHeight],
      captureRoot,
      pageRoot,
      pageContent,
      finish,
      edgeLight,
      chrome,
    })
    retirePublication.current?.()
    retirePublication.current = retire
  }, [store, id, runtime, effectiveLive, sourceWidth, sourceHeight, captureRoot, pageRoot, pageContent, finish, edgeLight, chrome])
  useEffect(() => () => {
    retirePublication.current?.()
    retirePublication.current = null
  }, [store])

  // Content reaches the container by whichever door this wiring has. Both
  // render the SAME element into the SAME container; only the reconciler
  // that owns the commit differs.
  const outward = root.wiring === 'canvas'
  // A part name addresses the selected source, not its host. Duplicate
  // names must retain separate DOM trees so removing either can recover.
  const contentKey = sourceContentKey(`${root.instanceId}:${sourceHostId}`, id)
  const wrapped =
    source === undefined ? null : (
      <SurfaceHandleContext value={handleValue}>{source}</SurfaceHandleContext>
    )
  const hasOutwardContent = source !== undefined
  const outwardElement = useMemo(
    () => <SurfaceOutwardContent store={outwardContent} />,
    [outwardContent],
  )

  // Publish the newest child before the browser paints. The portal-side
  // subscriber reconciles this node inside one stable component, which
  // preserves DOM identity, focus, selection, form state, and scroll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (outward) outwardContent.publish(wrapped)
  })

  // Register once per source identity. Content changes travel through the
  // store above and do not tear this entry down.
  useLayoutEffect(() => {
    if (!outward || !host || !captureRoot || !hasOutwardContent) return
    return host.registerSource({
      key: contentKey,
      container: captureRoot,
      content: outwardElement,
    })
  }, [outward, host, captureRoot, hasOutwardContent, contentKey, outwardElement])

  return (
    <SurfacePartContext value={part}>
      {!outward && wrapped !== null && captureRoot
        ? createPortal(wrapped, captureRoot, contentKey)
        : null}
      {children}
    </SurfacePartContext>
  )
}

function createCaptureContainer(): HTMLElement {
  const node = document.createElement('div')
  node.className = 'ui-root'
  markSourceRoot(node)
  // Declare the size rather than let layout find it. `drawElementImage`
  // rasterizes an element at its own layout box, and a container whose
  // children are `position: fixed` — every portaled layer — contributes
  // nothing to its parent's height. An undeclared container measures zero
  // and draws an empty rectangle, with clean paints and no error anywhere.
  node.style.width = `${DEFAULT_SIZE[0]}px`
  node.style.height = `${DEFAULT_SIZE[1]}px`
  // A parked capture must never hold the real pointer. A drag consumer inside
  // (react-resizable-panels calls `setPointerCapture` per move) would
  // otherwise capture the actual mouse, and every trusted pointer event
  // retargets to the parked element: the canvas goes silent mid-gesture.
  guardPointerCapture(node)
  return node
}
