// Overview — the tagline, one demo running live, and an index of every demo
// that chooses which one runs. The catalog (sceneCatalog.ts) is the only list:
// a new entry appears in the index and can take the stage with no change here.
import { useEffect, useRef, useState } from 'react'
import { AgentPromptButton } from '../../components/AgentPromptButton'
import { MunariLogo } from '../../components/MunariLogo'
import '../../components/system'
import { DEMOS, GUIDE_URL, SOURCE_ROOT, BROWSER_GUIDE, INSTALL_SNIPPET, runsHere, type Demo } from '../../components/sceneCatalog'
import { HomeSeam } from './HomeSeam'
import { HomeStage } from './HomeStage'
import { sceneUrl } from '../../captureMode'
import { PHONE } from '../../lib/phoneWindow'
import { useMediaQuery } from '../../lib/useMediaQuery'
import './home.css'

interface HomeProps { onReady?: () => void }

export function HomeApp({ onReady }: HomeProps) {
  const [ready, setReady] = useState(false)
  const isPhone = useMediaQuery(PHONE)
  const listed = DEMOS.filter((entry) => runsHere(entry.id, isPhone))
  const [chosen, setChosen] = useState<Demo>(DEMOS[0])
  // A tablet's window can narrow to a phone's while a demo is on the stage.
  const demo = runsHere(chosen.id, isPhone) ? chosen : listed[0]
  const stageRef = useRef<HTMLElement>(null)

  // The opening cover lifts once the page's own faces have loaded, so the
  // first visible frame is set in them.
  useEffect(() => {
    let alive = true
    void document.fonts.ready.then(() => {
      if (!alive) return
      setReady(true)
      requestAnimationFrame(() => onReady?.())
    })
    return () => { alive = false }
  }, [onReady])

  const choose = (next: Demo) => {
    setChosen(next)
    const stage = stageRef.current
    if (!stage) return
    const stageIsAboveView = stage.getBoundingClientRect().top < 0
    if (stageIsAboveView) stage.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <div className="home-page" data-page-ready={ready || undefined}>
      <header className="home-header m-page-header">
        <a href={sceneUrl('home')} aria-label="Munari">
          <span aria-hidden><MunariLogo /></span>
        </a>
        <nav aria-label="Project">
          <a className="m-touch-target" href={sceneUrl('why')}>Why Munari</a>
          <a className="m-touch-target" href={GUIDE_URL} target="_blank" rel="noreferrer">Guide</a>
          <a className="m-touch-target" href={SOURCE_ROOT} target="_blank" rel="noreferrer">GitHub</a>
        </nav>
        <AgentPromptButton />
      </header>

      <main>
        <section className="home-intro" aria-labelledby="home-title">
          <h1 id="home-title">HTML, 3D, and Shaders, Unified.</h1>
          <div className="home-intro-body">
            <p>Native-grade lighting, optics, and physical motion on real DOM components—without turning your website into a full-canvas app.</p>
            <HomeSeam />
          </div>
        </section>

        <a className="home-skip" href="#home-index">Skip to all demos</a>
        <HomeStage ref={stageRef} demo={demo} />

        <section className="home-index" id="home-index" tabIndex={-1} aria-label="Demos">
          <ul>
            {listed.map((entry) => (
              <li key={entry.id}>
                <button type="button" aria-pressed={entry.id === demo.id} onClick={() => choose(entry)}>
                  <img src={`/thumbs/${entry.id}.jpg`} alt="" loading="lazy" />
                  <b>{entry.title}</b>
                  <span>{entry.headline}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="home-facts" aria-labelledby="home-facts-title">
          <h2 id="home-facts-title">What it does</h2>
          <dl>
            <div>
              <dt>Light, glass and curves on HTML</dt>
              <dd>Light separate components from one source, refract live text through glass, or bend and curl a form with WebGPU shaders.</dd>
            </div>
            <div>
              <dt>Keeps the real DOM working</dt>
              <dd>Clicks, typing, focus, scrolling and text selection reach the live React elements, on curved and lit geometry too.</dd>
            </div>
            <div>
              <dt>Draws only when something changes</dt>
              <dd>Components stay in the page layout, enter 3D without a blank frame or lost state, and stop drawing at rest.</dd>
            </div>
          </dl>
        </section>

        <section className="home-start" aria-labelledby="home-start-title">
          <h2 id="home-start-title">Get started</h2>
          <CopyLine text={INSTALL_SNIPPET} />
          <p>
            Follow <a href={GUIDE_URL} target="_blank" rel="noreferrer">the guide</a> to put your first component in a scene, or read <a href={sceneUrl('why')}>Why Munari</a> for how it compares with CSS and full-canvas WebGL.
            Chrome 157 and later draw live elements directly with <a href={BROWSER_GUIDE} target="_blank" rel="noreferrer">HTML-in-canvas</a>. Safari, Firefox and iOS run the same components once you turn snapDOM on.
          </p>
        </section>
      </main>

      <footer className="home-footer">
        <p>Named for the Italian designer Bruno Munari.</p>
        <span className="home-footer-links">
          <a className="m-touch-target" href={sceneUrl('why')}>Why Munari</a>
          <a className="m-touch-target" href={sceneUrl('style')}>Style guide</a>
          <a className="m-touch-target" href={`${SOURCE_ROOT}/issues`} target="_blank" rel="noreferrer">Feedback</a>
        </span>
      </footer>
    </div>
  )
}

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <div className="home-copy">
      <code>{text}</code>
      <button type="button" className="m-touch-target" onClick={() => { void navigator.clipboard.writeText(text).then(() => setCopied(true)) }}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
