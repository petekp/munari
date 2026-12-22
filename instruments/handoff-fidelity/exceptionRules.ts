// Exception rules — the named pixel differences gate:handoff-fidelity accepts,
// in the order the judge tries them.
//
// The law: a differing pixel is excepted by the first rule whose mask accepts
// its delta (0 < delta <= the mask's level at that pixel). Every other
// differing pixel fails. A mask comes from the page's measured geometry, never
// from where the frames differ (compareFrames.mjs), and its level is the most
// channel levels the rule accepts there, 0 where it does not cover the pixel.
//
// The rules, one per decision, each stated with the level it accepts:
//   ramp         1 level on a rounded edge's antialiasing ramp (#92).
//   caret        1 level on content painted after a focused field (#93).
//   scaled       1 level on an image a case names that draws at a size other
//                than its natural size (#100).
//   edge         up to SELECTION_EDGE_LEVELS on a selected line's first and
//                last device column (#98).
//   transformed  up to TRANSFORMED_LEVELS on text or content a case names that
//                draws rotated or scaled (#104).
//   motion       up to the levels a content's speed allows, on content a linear
//                translation moves (#101).
//
// The highlight an ElementSurface copy leaves out (#91) is not a rule: it is decided from the
// page with and without the selection, and stays in pixelJudge.ts. This table
// names the rules; pixelJudge.ts applies them, compareFrames.mjs builds their
// masks, and handoffLines.mjs, report.ts and faultVerdict.ts read them by name.

export type ExceptionRuleName = 'ramp' | 'caret' | 'scaled' | 'edge' | 'transformed' | 'motion'

export interface ExceptionRule {
  readonly name: ExceptionRuleName
  /** The number of the decision in docs/decisions that sets the rule. */
  readonly decision: number
  /** What the rule covers, as the gate's lines phrase a count of its pixels. */
  readonly what: string
}

export const EXCEPTION_RULES: readonly ExceptionRule[] = [
  { name: 'ramp', decision: 92, what: 'corner ramp px' },
  { name: 'caret', decision: 93, what: 'px after the focused field' },
  { name: 'scaled', decision: 100, what: 'scaled image px' },
  { name: 'edge', decision: 98, what: 'selection edge px' },
  { name: 'transformed', decision: 104, what: 'transformed px' },
  { name: 'motion', decision: 101, what: 'moving px' },
]
