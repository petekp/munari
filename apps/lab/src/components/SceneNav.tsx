// Scene navigation — one bar above a demo's own viewport: the wordmark home,
// what the demo is and what to try, its place in the catalog, and the
// neighbouring demos. The demo frame below keeps the rest of the window.

import { AgentPromptButton } from './AgentPromptButton'
import { CaptureEngineStatus } from './CaptureEngineStatus'
import { MunariLogo } from './MunariLogo'
import { DEMOS, demoFor, plateNumber, runsHere, sourceFor } from './sceneCatalog'
import { Bar } from './system'
import { PHONE } from '../lib/phoneWindow'
import { useMediaQuery } from '../lib/useMediaQuery'
import { sceneUrl } from '../captureMode'
import './siteShell.css'

interface SceneNavProps {
  active: string
  onSelect: (id: string) => void
}

export function SceneNav({ active, onSelect }: SceneNavProps) {
  const demo = demoFor(active)
  const isPhone = useMediaQuery(PHONE)
  const listed = DEMOS.filter((entry) => runsHere(entry.id, isPhone))
  const index = listed.findIndex((entry) => entry.id === active)
  // A demo the phone does not list keeps its place in the catalog, so its bar
  // still leads to the demos on either side of it.
  const place = DEMOS.findIndex((entry) => entry.id === active)
  const previous = place >= 0 ? DEMOS.slice(0, place).filter((entry) => listed.includes(entry)).at(-1) : undefined
  const next = place >= 0 ? DEMOS.slice(place + 1).find((entry) => listed.includes(entry)) : undefined
  const instruction = (isPhone && demo?.phoneInstruction) || demo?.instruction

  const go = (id: string) => (event: React.MouseEvent) => {
    event.preventDefault()
    onSelect(id)
  }

  return (
    <Bar
      lead={<a href={sceneUrl('home')} className="site-bar-logo m-touch-target" aria-label="Munari home"><span aria-hidden><MunariLogo start="rest" /></span></a>}
      title={demo?.title ?? active}
      titleTag="h1"
      instruction={runsHere(active, isPhone) ? instruction : undefined}
      compactControls={<>
        <NeighbourLink demo={previous} direction="Previous" onSelect={go} />
        <NeighbourLink demo={next} direction="Next" onSelect={go} />
      </>}
      links={<>
        <CaptureEngineStatus />
        {index >= 0 && <span className="m-readout m-quiet">{plateNumber(index)} / {plateNumber(listed.length - 1)}</span>}
        {previous && <a className="m-link m-link--nav" href={sceneUrl(previous.id)} onClick={go(previous.id)}>Previous<span className="sr-only">: {previous.title}</span></a>}
        {next && <a className="m-link m-link--nav" href={sceneUrl(next.id)} onClick={go(next.id)}>Next<span className="sr-only">: {next.title}</span></a>}
        <a className="m-link m-link--nav" href={sourceFor(active)} target="_blank" rel="noreferrer">Source</a>
        <AgentPromptButton />
      </>}
    />
  )
}

interface NeighbourLinkProps {
  demo: { id: string; title: string } | undefined
  direction: 'Previous' | 'Next'
  onSelect: (id: string) => (event: React.MouseEvent) => void
}

/**
 * A chevron to the neighbouring demo, muted at either end of the catalog. It
 * stays one focusable link there, so focus is not lost when Next reaches the
 * last demo.
 */
function NeighbourLink({ demo, direction, onSelect }: NeighbourLinkProps) {
  return (
    <a
      className="site-bar-chevron"
      href={demo && sceneUrl(demo.id)}
      onClick={demo && onSelect(demo.id)}
      role={demo ? undefined : 'link'}
      tabIndex={demo ? undefined : 0}
      aria-disabled={demo ? undefined : true}
      aria-label={demo ? `${direction}: ${demo.title}` : direction}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <polyline points={direction === 'Previous' ? '10,3 5,8 10,13' : '6,3 11,8 6,13'} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </a>
  )
}
