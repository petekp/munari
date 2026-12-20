import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { captureEngine, getGpuHostStats, paintStats, supportsCapture, useSurfaceBrowserRefusal } from '@petepetrash/munari/gpu'
import { showChrome, showShell } from './bareMode'
import { HomeApp } from './scenes/home/Home'
import { SceneNav } from './components/SceneNav'
import { BROWSER_GUIDE, DEMOS, demoFor, type DemoId } from './components/sceneCatalog'
import { SceneBoundary } from './components/SceneBoundary'
import { DemoFrame } from './components/DemoFrame'
import { announcePageReady, revealSite } from './components/siteOpening'
import { sceneUrl } from './captureMode'
import { DEMO_PAGES } from './demoPages'
import type { LabEngineLabel } from './lib/devGlobals'
import { lazyPage } from './lib/lazyPage'

// Shared Three.js/R3F room stage and loader loaded lazily so `/gpu` pages fetch zero Three.js.
const ThreeRoomStage = lazy(() => import('./ThreeRoomStage').then(m => ({ default: m.ThreeRoomStage })))
const ThreePageLoading = lazy(() => import('./components/ThreePageLoading').then(m => ({ default: m.ThreePageLoading })))
const FisheyeApp = lazyPage(() => import('./scenes/fisheye/Fisheye'), 'FisheyeApp')
const SliderApp = lazyPage(() => import('./scenes/slider/Slider'), 'SliderApp')
const VeilApp = lazyPage(() => import('./scenes/veil/Veil'), 'VeilApp')
const OpticsApp = lazyPage(() => import('./scenes/optics/Optics'), 'OpticsApp')
const CandidatesApp = lazyPage(() => import('./scenes/candidates/Candidates'), 'CandidatesApp')
const RefractionApp = lazyPage(() => import('./scenes/refraction/Refraction'), 'RefractionApp')
const GalleryApp = lazyPage(() => import('./scenes/gallery/Gallery'), 'GalleryApp')
const CrystalApp = lazyPage(() => import('./scenes/crystal/Crystal'), 'CrystalApp')
const ControlsApp = lazyPage(() => import('./scenes/controls/Controls'), 'ControlsApp')
const GravityApp = lazyPage(() => import('./scenes/gravity/Gravity'), 'GravityApp')
const LampApp = lazyPage(() => import('./scenes/lamp/Lamp'), 'LampApp')
const LightApp = lazyPage(() => import('./scenes/light/Light'), 'LightApp')
const CutawayPrototypeApp = lazyPage(() => import('./scenes/cutaway-prototype/CutawayPrototype'), 'CutawayPrototypeApp')
const DistortionWaveApp = lazyPage(() => import('./scenes/distortion-wave/DistortionWave'), 'DistortionWaveApp')
const RainApp = lazyPage(() => import('./scenes/rain/Rain'), 'RainApp')
const StyleApp = lazyPage(() => import('./scenes/style/Style'), 'StyleApp')
const WhyApp = lazyPage(() => import('./scenes/why/Why'), 'WhyApp')
const ArchitectureApp = lazyPage(() => import('./scenes/architecture/Architecture'), 'ArchitectureApp')
const PolymerPrototypeApp = lazyPage(() => import('./scenes/polymer-prototype/PolymerPrototype'), 'PolymerPrototypeApp')
const MaterialFinishesApp = lazyPage(() => import('./scenes/material-finishes/MaterialFinishes'), 'MaterialFinishesApp')
const FinishDemoApp = lazyPage(() => import('./scenes/finish-demo/FinishDemo'), 'FinishDemoApp')
const FrontierPrototypeApp = lazyPage(() => import('./scenes/frontier-prototype/FrontierPrototype'), 'FrontierPrototypeApp')
const BeyondPrototypeApp = lazyPage(() => import('./scenes/beyond-prototype/BeyondPrototype'), 'BeyondPrototypeApp')
const SignaturePrototypeApp = lazyPage(() => import('./scenes/signature-prototype/SignaturePrototype'), 'SignaturePrototypeApp')
const WordmarkApp = lazyPage(() => import('./scenes/wordmark/Wordmark'), 'WordmarkApp')
const GpuStudioApp = lazyPage(() => import('./scenes/gpu-studio/GpuStudio'), 'GpuStudioApp')
const StressApp = lazyPage(() => import('./scenes/stress/Stress'), 'StressApp')

// The promoted scene roster is decisions.md #75. URL-only studies stay beside
// it without claiming promotion: the candidates bench, refraction, gallery,
// crystal, and the controls / plume / marble-hand trio. Everything they render
// reaches the library through its published entries — this app is the proof
// that the public surface is sufficient.

const LAB_SCENES = [
  'workspace',
  'glass',
  'explode',
  'fisheye',
  'slider',
  'veil',
  'optics',
  'candidates',
  'refraction',
  'gallery',
  'crystal',
  'controls',
  'gravity',
  'lamp',
  'light',
  'cutaway-prototype',
  'rain',
  'distortion-wave',
  'wordmark',
  'style',
  'why',
  'architecture',
  'polymer-prototype',
  'material-finishes',
  'finish-demo',
  'frontier-prototype',
  'beyond-prototype',
  'signature-prototype',
  'gpu-studio',
  'stress',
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

const DEMO_IDS = new Set<string>(DEMOS.map((demo) => demo.id))

function isDemoId(scene: SceneId): scene is DemoId {
  return DEMO_IDS.has(scene)
}

function readScene(): SceneId {
  const q = new URLSearchParams(window.location.search).get('scene')
  // Home is the landing page a cold visitor should see first. Every browser gate names its scene in the URL, so
  // none of them ride this default.
  return isSceneId(q) ? q : 'home'
}


const PAGE_SCENES = {
  fisheye: FisheyeApp,
  slider: SliderApp,
  veil: VeilApp,
  optics: OpticsApp,
  refraction: RefractionApp,
  gallery: GalleryApp,
  crystal: CrystalApp,
  controls: ControlsApp,
  wordmark: WordmarkApp,
  style: StyleApp,
  why: WhyApp,
  architecture: ArchitectureApp,
  'polymer-prototype': PolymerPrototypeApp,
  'material-finishes': MaterialFinishesApp,
  'finish-demo': FinishDemoApp,
  'frontier-prototype': FrontierPrototypeApp,
  'beyond-prototype': BeyondPrototypeApp,
  'signature-prototype': SignaturePrototypeApp,
  candidates: CandidatesApp,
  gravity: GravityApp,
  lamp: LampApp,
  light: LightApp,
  'cutaway-prototype': CutawayPrototypeApp,
  rain: RainApp,
  'distortion-wave': DistortionWaveApp,
  'gpu-studio': GpuStudioApp,
  stress: StressApp,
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
  'polymer-prototype': 'Polymer prototype · Munari',
  'material-finishes': 'Material finishes · Munari',
  'finish-demo': 'Finishes in use · Munari',
  'frontier-prototype': 'Frontier prototypes · Munari',
  'beyond-prototype': 'Beyond flat UI · Munari',
  'signature-prototype': 'Signature prototypes · Munari',
} as const
const SITE_LAZY_PAGES = {
  style: StyleApp,
  why: WhyApp,
  architecture: ArchitectureApp,
  'polymer-prototype': PolymerPrototypeApp,
  'material-finishes': MaterialFinishesApp,
  'finish-demo': FinishDemoApp,
  'frontier-prototype': FrontierPrototypeApp,
  'beyond-prototype': BeyondPrototypeApp,
  'signature-prototype': SignaturePrototypeApp,
} as const
const OMITS_NOTICE = new Set<SceneId>(['home', 'why', 'architecture', 'polymer-prototype', 'material-finishes', 'finish-demo', 'frontier-prototype', 'beyond-prototype', 'signature-prototype', 'postcard', 'gpu-studio', 'stress'])
const EXPLAINS_MISSING_CAPTURE = new Set<SceneId>(['marble-hand', 'plume'])

function isSitePage(scene: SceneId): boolean {
  return scene in SITE_TITLES
}

function sceneDocumentTitle(scene: SceneId): string {
  if (scene in SITE_TITLES) {
    // SAFETY: `in` narrows `scene` to a key of `SITE_TITLES`.
    return SITE_TITLES[scene as keyof typeof SITE_TITLES]
  }
  return `${demoFor(scene)?.title ?? scene} · Munari`
}

function omitsTrialNotice(scene: SceneId): boolean {
  return OMITS_NOTICE.has(scene)
}

function renderSitePage(scene: SceneId) {
  if (scene === 'home') return <HomeApp onReady={revealSite} />
  if (scene in SITE_LAZY_PAGES) {
    // SAFETY: `in` narrows `scene` to a key of `SITE_LAZY_PAGES`.
    const Page = SITE_LAZY_PAGES[scene as keyof typeof SITE_LAZY_PAGES]
    return <Suspense fallback={null}><Page onReady={revealSite} /></Suspense>
  }
  return null
}

const ZERO_THREE_PAGE_SCENES = new Set<SceneId>([
  'home',
  'style',
  'why',
  'architecture',
  'polymer-prototype',
  'beyond-prototype',
  'signature-prototype',
  'frontier-prototype',
  'material-finishes',
  'finish-demo',
  'gpu-studio',
  'flight',
  'selection',
  'veil',
  'distortion-wave',
  'refraction',
  'candidates',
  'fisheye',
  'slider',
  'tear-planner',
])

function GpuPageReady() {
  useEffect(() => {
    let alive = true
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (alive) requestAnimationFrame(() => announcePageReady())
    })
    return () => { alive = false }
  }, [])
  return null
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
  // The overview and the other site pages hold no demo, and Postcard explains
  // its native page in its own UI. Marble Hand and Plume explain missing
  // capture in their own UI, but not a renderer the browser refuses.
  const showsNotice = showChrome && !omitsTrialNotice(scene)
  const showsCaptureNotice = showsNotice && unsupported && !EXPLAINS_MISSING_CAPTURE.has(scene)
  const showsRefusalNotice = showsNotice && !unsupported && browserRefusal !== null
  const notice =
    showsCaptureNotice ? (
      <details className="trial-notice">
        <summary>Standard HTML mode</summary>
        <p className="hint">
          This browser doesn’t have HTML-in-canvas available. The page content
          still works, but this example’s 3D interaction needs the experimental API.{' '}
          <a href={BROWSER_GUIDE} target="_blank" rel="noreferrer">See Chrome’s setup guide.</a>
        </p>
      </details>
    ) : showsRefusalNotice ? (
      <details className="trial-notice" data-refusal={browserRefusal}>
        <summary>Effect unavailable</summary>
        <p className="hint">
          This browser couldn’t draw this example’s effect, so you’re seeing the
          plain page. It still works; only the effect is missing.{' '}
          <a href={BROWSER_GUIDE} target="_blank" rel="noreferrer">See Chrome’s setup guide.</a>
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
  if (showShell) {
    const frameSrc = sceneUrl(scene, { framed: true })
    return (
      <div className="site-shell">
        <a className="site-skip" href="#site-content" onClick={(event) => {
          event.preventDefault()
          document.getElementById('site-content')?.focus()
        }}>Skip to demo</a>
        <SceneNav
          active={scene}
          onSelect={(id) => {
            if (!isSceneId(id)) return
            window.history.pushState(null, '', sceneUrl(id))
            setScene(id)
            setSearch(window.location.search)
          }}
        />
        <main className="site-content" id="site-content" tabIndex={-1}>
          <DemoFrame key={frameSrc} src={frameSrc} title={`${demoFor(scene)?.title ?? scene} demo`} />
        </main>
      </div>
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
