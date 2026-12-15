// Headline content — the lit headline, its introduction, and the light's controls.
// Native text retains layout and selection; the lamp reads these refs.
import { Slider, TextButton } from '@/components/system'
import type { LightContent } from './lightLampContent'

const LIGHT_HEIGHT_MIN = 220
const LIGHT_HEIGHT_MAX = 600

export function LightHeadline({ mastheadRef, headingRef, lineRefs, lightHeight, onLightHeight, degraded }: LightContent) {
  return (
    <header ref={mastheadRef} className="light-masthead relative pt-24 @max-[1050px]/demo:pt-[84px] @max-[760px]/demo:pt-14">
      <h1 ref={headingRef} className="light-masthead-title" aria-label="HTML, 3D, and Shaders, Unified.">
        <span ref={lineRefs[0]}><span className="light-headline-html">{'<html>'}</span>, <span className="light-headline-3d">3D</span>,</span>
        <span ref={lineRefs[1]}>and <span className="light-headline-shaders">Shaders</span>,</span>
        <span ref={lineRefs[2]} className="light-masthead-em">Unified.</span>
      </h1>
      <div className="light-masthead-details">
        <p className="light-masthead-copy">
          {degraded
            ? 'The headline is selectable HTML. The lamp could not start in this browser, so the page shows without its light.'
            : 'The headline is selectable HTML. A lamp above the page casts its shadows, and the bulb’s glass bends the live page behind it.'}
        </p>
        {!degraded && (
          <div className="light-masthead-tools">
            <Slider className="light-height" label="Light distance" unit="px" min={LIGHT_HEIGHT_MIN} max={LIGHT_HEIGHT_MAX} value={lightHeight} onChange={onLightHeight} />
            <TextButton className="light-select-word" onClick={() => {
              const word = lineRefs[2].current
              if (!word) return
              const range = document.createRange()
              range.selectNodeContents(word)
              const selection = document.getSelection()
              selection?.removeAllRanges()
              selection?.addRange(range)
            }}>Select “Unified.”</TextButton>
          </div>
        )}
      </div>
    </header>
  )
}
