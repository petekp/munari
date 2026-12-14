// Lamp article — the page the lamp lights: a headline whose two lines the
// shadow pass reads as ink, and two columns of ordinary text.

import type { RefObject } from 'react'

export function LampArticle({
  headline,
  lineOne,
  lineTwo,
}: {
  headline: RefObject<HTMLHeadingElement | null>
  lineOne: RefObject<HTMLSpanElement | null>
  lineTwo: RefObject<HTMLSpanElement | null>
}) {
  return (
    <article className="lamp-article">
      <h1 ref={headline} className="lamp-headline">
        <span ref={lineOne}>Light reads</span>
        <br />
        <span ref={lineTwo}>the page.</span>
      </h1>
      <div className="lamp-columns">
        <p className="lamp-column">
          A screen has always been a light source pretending to be paper. This page
          drops the pretense: the words underneath are ordinary text, selectable and
          searchable like any other, and everything that looks like lighting is a
          second, separate layer that only ever darkens what is already there.
        </p>
        <p className="lamp-column">
          Move the lamp and the headline's own letters throw the shadow — not a
          drawn effect standing in for one, but a real occlusion computed from where
          the light sits, how high it hangs, and how far each glyph stands off the
          page beneath it.
        </p>
      </div>
    </article>
  )
}
