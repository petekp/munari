// Recorded comparisons — the live mode uses the same component as the lab.
import { createRoot } from 'react-dom/client'
import { GlassControl } from '../../../apps/lab/src/scenes/glass-lab/GlassControl'
import { symbols } from './symbols'
import { supportsCapture } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'
import './viewer.css'
import { kinds } from './recordings'
import { Screen } from './ReviewScreen'
import { Icon } from './ReviewIcon'
import { useReview } from './useReview'
import { Playback } from './Playback'
if (!supportsCapture()) enableSnapdomCapture({ always: true })
function App() {
  const state = useReview()
  const {
    kind,
    trial,
    before,
    previous,
    mode,
    blind,
    hidden,
    testEyes,
    zoom,
    magnify,
    pointer,
    showPointer,
    play,
    info,
    live,
    film,
    interrupted,
    source,
    f,
    ms,
    peak,
    phase,
    shortName,
    seek,
    select,
    swap,
    pick,
    label,
  } = state
  function renderHeader() {
    return (
      <header>
        <div className="brand">
          Munari<span>/</span>Glass lab
        </div>
        <nav aria-label="Control">
          {kinds.map((k, i) => (
            <button
              key={k}
              title={shortName[k] + ' (' + (i + 1) + ')'}
              aria-pressed={k === kind}
              onClick={() => pick(k, trial)}
            >
              {shortName[k]}
            </button>
          ))}
        </nav>
        <div className="methods">
          {!live && (
            <button
              className="blind"
              title="Hide or reveal sources (B)"
              aria-pressed={hidden}
              onClick={testEyes}
            >
              {hidden ? 'Reveal' : 'Blind A/B'}
            </button>
          )}
          <button
            className="info"
            onClick={() => {
              play(false)
              info.current?.showModal()
            }}
          >
            <Icon name="detail" />
            Method
          </button>
        </div>
      </header>
    )
  }
  function renderModes() {
    return (
      <div className="top">
        <div className="seg" aria-label="Display">
          {blind !== null ? (
            <>
              <button aria-pressed={mode === blind} onClick={() => select(blind)}>
                A
              </button>
              <button aria-pressed={mode !== blind} onClick={() => select(1 - blind)}>
                B
              </button>
            </>
          ) : (
            <>
              <button aria-pressed={mode === 0} onClick={() => select(0)}>
                {interrupted ? 'Before' : 'iOS'}
              </button>
              {!interrupted && (
                <button
                  aria-pressed={mode === 1 && before}
                  onClick={() => {
                    previous(true)
                    select(1)
                  }}
                >
                  Before
                </button>
              )}
              <button
                aria-pressed={mode === 1 && !before}
                onClick={() => {
                  previous(false)
                  select(1)
                }}
              >
                After
              </button>
              <button className="diff" aria-pressed={mode === 2} onClick={() => select(mode === 2 ? 1 : 2)}>
                Difference
              </button>
            </>
          )}
        </div>
        <button className="live" disabled={hidden} aria-pressed={live} onClick={() => select(live ? 1 : 3)}>
          <Icon name={live ? 'back' : 'touch'} />
          {live ? 'Back to replay' : 'Try live'}
        </button>
      </div>
    )
  }
  function renderImage() {
    return (
      <article className="studio" data-diff={mode === 2}>
        <div className="headline">
          <span>
            <i className={hidden ? 'dot' : 'dot m' + mode} />
            {label}
          </span>
          {!live && (
            <div>
              <button
                aria-label="Show touch"
                title="Show touch (T)"
                aria-pressed={pointer && !zoom}
                onClick={() => {
                  if (zoom) magnify(false)
                  showPointer(zoom || !pointer)
                }}
              >
                <Icon name="path" />
              </button>
              <button
                aria-label="Zoom"
                title="Zoom and drag (Z)"
                aria-pressed={zoom}
                onClick={() => magnify(!zoom)}
              >
                <Icon name="zoom" />
              </button>
            </div>
          )}
        </div>
        <div className="stage">
          {live ? (
            <GlassControl
              key={kind + trial}
              kind={kind}
              reverse={film.reverse}
              start={film.start}
              symbols={symbols(film.mask)}
              labels={film.words}
            />
          ) : (
            <Screen {...{ film, source, kind, frame: f, mode, zoom, onChange: swap, showTouch: pointer }} />
          )}
        </div>
        <div className="meta">
          {live ? (
            <span>
              {kind === 'switch'
                ? 'Hold the switch, then slide.'
                : kind === 'segments'
                  ? 'Hold the selection, then drag.'
                  : 'Hold the thumb and change the level.'}
            </span>
          ) : (
            <>
              <span className="phase">{phase}</span>
              {mode === 2 && (
                <button
                  className="peak"
                  title="Jump to the largest average color difference in the measured region"
                  onClick={() => seek(peak)}
                >
                  Largest difference
                </button>
              )}
              <span className="digits">
                {ms < 0 ? '−' : '+'}
                {Math.abs(ms).toFixed(1)} ms
              </span>
            </>
          )}
        </div>
      </article>
    )
  }
  function renderShortcuts() {
    return (
      <footer>
        {live ? (
          <span>Real-time WebGPU. Press Esc to return.</span>
        ) : (
          <>
            <span>
              <kbd>Space</kbd> {hidden || interrupted ? 'Compare' : 'iOS'}
            </span>
            {!hidden && !interrupted && (
              <span>
                <kbd>V</kbd> Before / After
              </span>
            )}
            <span>
              <kbd>F</kbd> {interrupted ? 'Foreground' : 'Re-press'}
            </span>
            <span>
              <kbd>←</kbd>
              <kbd>→</kbd> Step
            </span>
            <span>
              <kbd>P</kbd> Play
            </span>
            {hidden ? (
              <span>
                <kbd>B</kbd> Reveal
              </span>
            ) : (
              <span>
                <kbd>D</kbd> Difference
              </span>
            )}
          </>
        )}
      </footer>
    )
  }
  return (
    <>
      {renderHeader()}
      <main>
        <div className="work">
          {renderModes()}
          {renderImage()}
          <Playback state={state} />
          {renderShortcuts()}
        </div>
      </main>
      <dialog ref={info}>
        <button className="close" onClick={() => info.current?.close()} aria-label="Close">
          <Icon name="close" />
        </button>
        <h2>{interrupted ? 'Interrupting the return' : 'Foreground transfer'}</h2>
        <p>{film.description}</p>
        {interrupted ? (
          <>
            <p>
              Choose Just before, then use the right arrow to deliver the second press. Space switches
              versions at the same instant. Times mark the first draw that includes each input.
            </p>
            <p>
              Before clears the deformation on contact. After lets it settle while the next movement starts.
              Both use Munari’s draw-time sampler.
            </p>
          </>
        ) : (
          <>
            <p>
              Watch the selected content as the lens expands and contracts. After accounts for the overlap
              between the two fading copies of that content.
            </p>
            <p>
              The markers show the darkest sampled highlights during lift and return. The first press in each
              launch started changing later on iOS.
            </p>
            <p>
              Space switches to iOS. V compares both web versions. The display can introduce additional
              latency.
            </p>
          </>
        )}
        <p>
          Difference magnifies the channel differences fourfold. Try live runs the revised response in WebGPU.
        </p>
      </dialog>
    </>
  )
}
const mount = document.getElementById('root')
if (mount) createRoot(mount).render(<App />)
