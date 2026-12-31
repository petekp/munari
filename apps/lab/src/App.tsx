import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { captureEngine, getGpuHostStats, paintStats, supportsCapture, useSurfaceBrowserRefusal } from '@petepetrash/munari/gpu'
import { FRAMED, SCREEN_EDGE, showChrome, showShell } from './bareMode'
import { HomeApp } from './scenes/home/Home'
import { SceneNav } from './components/SceneNav'
import { BROWSER_GUIDE, DEMOS, demoFor, runsHere, type DemoId } from './components/sceneCatalog'
import { SceneBoundary } from './components/SceneBoundary'
import { DemoFrame } from './components/DemoFrame'
import { DesktopOnlyNotice } from './components/DesktopOnlyNotice'
import { announcePageReady, revealSite, useReadyAfterFonts } from './components/siteOpening'
import { sceneUrl } from './captureMode'
import { DEMO_PAGES } from './demoPages'
import type { LabEngineLabel } from './lib/devGlobals'
import { lazyPage } from './lib/lazyPage'
import { PHONE } from './lib/phoneWindow'
import { useMediaQuery } from './lib/useMediaQuery'

// Shared Three.js/R3F room stage and loader loaded lazily so `/gpu` pages fetch zero Three.js.
const ThreeRoomStage = lazy(() => import('./ThreeRoomStage').then(m => ({ default: m.ThreeRoomStage })))
const ThreePageLoading = lazy(() => import('./components/ThreePageLoading').then(m => ({ default: m.ThreePageLoading })))

// The promoted scene roster is decisions.md #75. URL-only studies stay beside
// it without claiming promotion, such as the candidates bench, refraction and
// gallery. Everything they render reaches the library through its published
// entries — this app is the proof that the public surface is sufficient.

const LAB_SCENES = [
  'workspace',
  'glass',
  'fisheye',
  'slider',
  'veil',
  'optics',
  'candidates',
  'refraction',
  'gallery',
  'light',
  'cutaway-prototype',
  'rain',
  'distortion-wave',
  'wordmark',
  'style',
  'why',
  'architecture',
  'material-finishes',
  'finish-demo',
  'edge-light',
  'effects',
  'materials',
  'frontier-prototype',
  'gpu-studio',
  'stress',
  'dimmer',
] as const

type SceneId = 'home' | DemoId | (typeof LAB_SCENES)[number]
const SCENES: readonly SceneId[] = ['home', ...DEMOS.map((demo) => demo.id), ...LAB_SCENES]


// `?scene=glass` opens that scene directly. Not a router — just enough
// of one that a scene can be linked, reloaded into, and screenshotted
// without a human clicking a chip first.
const SCENE_IDS = new Set<string>(SCENES)

/** Whether a `?scene=` value names a scene this build ships. */
function isSceneId(value: string | null): value is SceneId {
  return value !== null && SCENE_IDS.has(value)
}

function isDemoId(scene: SceneId): scene is DemoId {
  return scene in DEMO_PAGES
}

function readScene(): SceneId {
  const q = new URLSearchParams(window.location.search).get('scene')
  // Home is the landing page a cold visitor should see first. Every browser gate names its scene in the URL, so
  // none of them ride this default.
  return isSceneId(q) ? q : 'home'
}


const PAGE_SCENES = {
  fisheye: lazyPage(() => import('./scenes/fisheye/Fisheye'), 'FisheyeApp'),
  slider: lazyPage(() => import('./scenes/slider/Slider'), 'SliderApp'),
  veil: lazyPage(() => import('./scenes/veil/Veil'), 'VeilApp'),
  optics: lazyPage(() => import('./scenes/optics/Optics'), 'OpticsApp'),
  refraction: lazyPage(() => import('./scenes/refraction/Refraction'), 'RefractionApp'),
  gallery: lazyPage(() => import('./scenes/gallery/Gallery'), 'GalleryApp'),
  wordmark: lazyPage(() => import('./scenes/wordmark/Wordmark'), 'WordmarkApp'),
  style: lazyPage(() => import('./scenes/style/Style'), 'StyleApp'),
  why: lazyPage(() => import('./scenes/why/Why'), 'WhyApp'),
  architecture: lazyPage(() => import('./scenes/architecture/Architecture'), 'ArchitectureApp'),
  'material-finishes': lazyPage(() => import('./scenes/material-finishes/MaterialFinishes'), 'MaterialFinishesApp'),
  'finish-demo': lazyPage(() => import('./scenes/finish-demo/FinishDemo'), 'FinishDemoApp'),
  'edge-light': lazyPage(() => import('./scenes/edge-light/EdgeLight'), 'EdgeLightApp'),
  effects: lazyPage(() => import('./scenes/effects/Effects'), 'EffectsApp'),
  materials: lazyPage(() => import('./scenes/materials/Materials'), 'MaterialsApp'),
  'frontier-prototype': lazyPage(() => import('./scenes/frontier-prototype/FrontierPrototype'), 'FrontierPrototypeApp'),
  candidates: lazyPage(() => import('./scenes/candidates/Candidates'), 'CandidatesApp'),
  light: lazyPage(() => import('./scenes/light/Light'), 'LightApp'),
  'cutaway-prototype': lazyPage(() => import('./scenes/cutaway-prototype/CutawayPrototype'), 'CutawayPrototypeApp'),
  rain: lazyPage(() => import('./scenes/rain/Rain'), 'RainApp'),
  'distortion-wave': lazyPage(() => import('./scenes/distortion-wave/DistortionWave'), 'DistortionWaveApp'),
  'gpu-studio': lazyPage(() => import('./scenes/gpu-studio/GpuStudio'), 'GpuStudioApp'),
  stress: lazyPage(() => import('./scenes/stress/Stress'), 'StressApp'),
  dimmer: lazyPage(() => import('./scenes/dimmer/Dimmer'), 'DimmerApp'),
} as const

/**
 * The scenes that ARE pages, with their own overlay canvas on top, rather
 * than content inside the one shared 3D room. They take the whole route;
 * `null` means the room renders it.
 */
function pageSceneFor(scene: SceneId) {
  if (scene === 'home') return <HomeApp />
  // Each page's code starts here, beside ThreePageLoading's, which a Three.js
  // page renders inside (lib/lazyPage.ts).
  if (isDemoId(scene)) {
    const DemoPage = DEMO_PAGES[scene]
    DemoPage.preload()
    return <DemoPage />
  }
  if (scene in PAGE_SCENES) {
    // SAFETY: `in` narrows `scene` to a key of `PAGE_SCENES`.
    const StudyPage = PAGE_SCENES[scene as keyof typeof PAGE_SCENES]
    StudyPage.preload()
    return <StudyPage />
  }
  return null
}

const SITE_TITLES = {
  home: 'Munari · Live HTML in 3D',
  style: 'Style guide · Munari',
  why: 'Why Munari · Munari',
  architecture: 'Architecture · Munari',
  'material-finishes': 'Material finishes · Munari',
  'finish-demo': 'Finishes in use · Munari',
  materials: 'Materials · Munari',
  'frontier-prototype': 'Frontier prototypes · Munari',
} as const
const OMITS_NOTICE = new Set<SceneId>(['home', 'why', 'architecture', 'material-finishes', 'finish-demo', 'materials', 'frontier-prototype', 'gpu-studio', 'stress'])
const EXPLAINS_MISSING_CAPTURE = new Set<SceneId>(['marble-hand', 'plume'])

function isSitePage(scene: SceneId): scene is keyof typeof SITE_TITLES {
  return scene in SITE_TITLES
}

function sceneDocumentTitle(scene: SceneId): string {
  if (isSitePage(scene)) return SITE_TITLES[scene]
  return `${demoFor(scene)?.title ?? scene} · Munari`
}

function omitsTrialNotice(scene: SceneId): boolean {
  return OMITS_NOTICE.has(scene)
}

function renderSitePage(scene: SceneId) {
  if (scene === 'home') return <HomeApp onReady={revealSite} />
  if (!isSitePage(scene)) return null
  const Page = PAGE_SCENES[scene]
  return <Suspense fallback={null}><Page onReady={revealSite} /></Suspense>
}

const ZERO_THREE_PAGE_SCENES = new Set<SceneId>([
  'home',
  'style',
  'why',
  'architecture',
  'frontier-prototype',
  'material-finishes',
  'finish-demo',
  'materials',
  'gpu-studio',
  'quick-settings',
  'flight',
  'selection',
  'veil',
  'distortion-wave',
  'refraction',
  'candidates',
  'fisheye',
  'slider',
  'tear-planner',
  'dimmer',
])

function GpuPageReady() {
  useReadyAfterFonts(announcePageReady)
  return null
}

interface DemoShellProps {
  scene: SceneId
  needsComputer: boolean
  onSelect: (id: string) => void
}

/** A demo's page: its bar, and its frame or the notice that it needs a computer. */
function DemoShell({ scene, needsComputer, onSelect }: DemoShellProps) {
  const demo = demoFor(scene)
  const title = demo?.title ?? scene
  const reachesEdge = demo?.edgeToEdge === true
  const frameSrc = sceneUrl(scene, { framed: reachesEdge ? 'edge' : true })
  return (
    <div className="site-shell">
      <a className="site-skip" href="#site-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('site-content')?.focus()
      }}>Skip to demo</a>
      <SceneNav active={scene} onSelect={onSelect} />
      <main className="site-content" id="site-content" tabIndex={-1}>
        {needsComputer
          ? <DesktopOnlyNotice title={title} />
          : <DemoFrame key={frameSrc} src={frameSrc} title={`${title} demo`} edgeToEdge={reachesEdge} />}
      </main>
    </div>
  )
}

export default function App() {
  const unsupported = !supportsCapture()
  // Capture can run while the scene's renderer cannot, so a page that passes
  // supportsCapture() still needs to say when its effect is missing.
  const browserRefusal = useSurfaceBrowserRefusal()
  const [scene, setScene] = useState(readScene)
  const [, setSearch] = useState(() => window.location.search)

  // index.html paints the overview's white while this document is still
  // empty. Framed lab scenes keep their bench; the shell stays white.
  useLayoutEffect(() => {
    const style = document.documentElement.style
    const previous = style.getPropertyValue('--document-background')
    style.setProperty('--document-background', showShell || isSitePage(scene) ? '#fff' : 'var(--bench)')
    return () => { style.setProperty('--document-background', previous) }
  }, [scene])

  const isPhone = useMediaQuery(PHONE)
  // A demo's frame can be as small as a phone on a larger screen, so only the
  // window that is the whole page decides this.
  const needsComputer = !FRAMED && !runsHere(scene, isPhone)

  const isShell = showShell && !isSitePage(scene)
  const drawsToEdge = isShell || demoFor(scene)?.edgeToEdge === true
  useLayoutEffect(() => {
    if (SCREEN_EDGE) document.documentElement.dataset.screenEdge = drawsToEdge ? 'frame' : SCREEN_EDGE
  }, [drawsToEdge])

  useEffect(() => {
    document.title = sceneDocumentTitle(scene)
  }, [scene])

  // …and the URL stays authoritative afterwards. Without this, navigating
  // by URL only works on a cold load: back/forward alone does not reload,
  // so the initializer above never runs again and the scene silently stays
  // put — the same screenshot twice, which is a very quiet way to draw the
  // wrong conclusion about a change you just made.
  useEffect(() => {
    const onPop = () => {
      setScene(readScene())
      setSearch(window.location.search)
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
    }
  }, [])

  // Console story: the kernel stamps nothing on `window`, so the app hangs
  // the paint ledger where devtools probes can reach it, as
  // `__munari.stats()`. This is a consumer choice, not library behavior
  // — the seam it reads is `paintStats()` (decisions.md #7).
  useEffect(() => {
    window.__munari = {
      stats: paintStats,
      gpuStats: getGpuHostStats,
      // Which engine actually answered, for the per-engine browser gates.
      // The URL says what was asked for; this says what was installed.
      engine: (): LabEngineLabel => {
        if (!supportsCapture()) return 'none'
        return captureEngine().name
      },
    }
  }, [])

  // A missing trial is a degraded lab, not a blocked one. Every scene keeps
  // its page DOM: `surfaceSourceHost` catches UnsupportedPlatformError and
  // leaves the page presented, so the DOM presenters stay mounted and
  // the r3f tree survives. Measured 2026-08-22, Chrome without the flag,
  // all 14 scenes: zero page errors, 100% of sampled points take a caret.
  //
  // This replaced a full-page block that was correct when it was written —
  // a Surface used to throw out of the Canvas and take the whole tree with
  // it, leaving a solid black <body> and no message (2026-08-03). The
  // library fixed the throw; the block outlived the fault and hid the one
  // property that is hardest to get from the raw API, which is that the
  // content is still there.
  //
  // What DOESN'T come back is content that lives only in a source with no
  // page-side presenter. Measure that by what a READER can reach — text
  // outside any parked canvas and outside `aria-hidden` — not by
  // `body.innerText`, which counted a parked capture as a second copy
  // and scored Selection at 67% when it was already whole.
  //
  // Measured that way on 2026-08-23, the five nav scenes of the time were all
  // 100%: flight, genie, logo and selection author a page copy, and knobs has
  // a degraded branch of its own (see `supported` in Knobs.tsx). The scenes
  // promoted since, and the URL-only scenes, have not been measured this way.

  // Never blocking, and `pointer-events: none` so it cannot eat a click on
  // the degraded page underneath — a notice that broke the interactivity it
  // is describing would be its own contradiction.
  // Closed by default, and small enough to sit in a corner none of the
  // scenes use. The full notice was a 560x150 panel pinned bottom-centre,
  // where it covered the genie dock outright; measured across the five nav
  // scenes at that size, every corner collided with something, and at
  // 250x34 the bottom-left corner is clear in all five (2026-08-23).
  //
  // <details> rather than a state flip: the disclosure, the keyboard
  // handling and the ARIA are the browser's, and this is the one piece of
  // lab furniture that shows up on a page whose whole subject is that the
  // browser's own machinery still works.
  // The overview and the other site pages hold no demo. Marble Hand and Plume
  // explain missing capture in their own UI, but not a renderer the browser
  // refuses.
  const showsNotice = showChrome && !omitsTrialNotice(scene)
  const showsCaptureNotice = showsNotice && unsupported && !EXPLAINS_MISSING_CAPTURE.has(scene)
  const showsRefusalNotice = showsNotice && !unsupported && browserRefusal !== null
  const notice =
    showsCaptureNotice ? (
      <details className="trial-notice">
        <summary className="m-touch-target">Standard HTML mode</summary>
        <p className="hint">
          This browser can’t capture HTML, so this example shows its plain page.
          The page still works. Chrome 157 and later can.{' '}
          <a href={BROWSER_GUIDE} target="_blank" rel="noreferrer">Read about HTML-in-canvas.</a>
        </p>
      </details>
    ) : showsRefusalNotice ? (
      <details className="trial-notice" data-refusal={browserRefusal}>
        <summary className="m-touch-target">Effect unavailable</summary>
        <p className="hint">
          This browser couldn’t draw this example’s effect, so you’re seeing the
          plain page, which still works.{' '}
          <a href={BROWSER_GUIDE} target="_blank" rel="noreferrer">Read about HTML-in-canvas.</a>
        </p>
      </details>
    ) : null

  // Full-width site pages (overview, style guide, Why Munari) have no sidebar.
  // Every demo assumes a window-sized canvas, so each keeps its own frame beside
  // navigation; replacing a frame avoids an extra joint-history entry.
  const sitePage = showShell ? renderSitePage(scene) : null
  if (sitePage !== null) {
    return <SceneBoundary key={scene} scene={scene}>{sitePage}</SceneBoundary>
  }
  if (showShell || needsComputer) {
    return (
      <DemoShell
        scene={scene}
        needsComputer={needsComputer}
        onSelect={(id) => {
          if (!isSceneId(id)) return
          window.history.pushState(null, '', sceneUrl(id))
          setScene(id)
          setSearch(window.location.search)
        }}
      />
    )
  }


  // The notice rides along rather than replacing the scene — see `unsupported`.
  const page = pageSceneFor(scene)
  if (page !== null) {
    return (
      <>
        <SceneBoundary key={scene} scene={scene}>
          {ZERO_THREE_PAGE_SCENES.has(scene) ? (
            <Suspense fallback={null}>
              {page}
              <GpuPageReady />
            </Suspense>
          ) : (
            <Suspense fallback={null}>
              <ThreePageLoading>{page}</ThreePageLoading>
            </Suspense>
          )}
        </SceneBoundary>
        {notice}
      </>
    )
  }

  return (
    <SceneBoundary key={scene} scene={scene}>
      <Suspense fallback={null}>
        <ThreeRoomStage
          scene={scene}
          showChrome={showChrome}
          notice={notice}
        />
      </Suspense>
    </SceneBoundary>
  )
}
