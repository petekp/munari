// Logo letter HTML — the markup one letter is captured from, and the paint a
// pose gives a glyph. logoLaw.ts owns the poses; Logo.tsx mounts one per letter.

import type * as React from 'react'
import { Surface } from '@petepetrash/munari'
import { LOGO_FONTS, LOGO_PALETTE, type LetterPose } from './logoLaw'
import type { LetterBox } from './logoScene'

/** The paint a pose puts on a glyph — shared by the page letter and its
 *  parked twin so the two can never drift. Size is em-relative here;
 *  the twin overrides it in px because a parked root inherits nothing. */
function glyphPaint(pose: LetterPose): React.CSSProperties {
  const f = LOGO_FONTS[pose.font]
  return {
    fontFamily: f.family,
    fontWeight: pose.weight,
    color: LOGO_PALETTE[pose.color],
    fontSize: `${f.trim}em`,
  }
}

export function LogoLetterHTML({ index, text, pose, box, fontPx }: { index: number; text: string; pose: LetterPose; box?: LetterBox; fontPx?: number }) {
  // Live: the conductor re-poses letters on a timer and the carried motion
  // writes a transform every frame, neither prompted by the user.
  return <Surface.HTML as="span" part={`letter-${index}`} size={box ? [box.w, box.h] : undefined} live>
    <span className="logo-twin" style={{ width: box?.w, height: box?.h, display: 'inline-flex', fontSize: fontPx }}>
      <span className="logo-twin-glyph" style={glyphPaint(pose)}>{text}</span>
    </span>
  </Surface.HTML>
}
