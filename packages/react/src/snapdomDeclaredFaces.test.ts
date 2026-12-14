import { describe, expect, it } from 'vitest'
import { parseRanges } from './snapdomDeclaredFaces'

describe('parseRanges', () => {
  it('reads a span, a single codepoint and a wildcard nibble', () => {
    expect(parseRanges('U+0100-02BA')).toEqual([[0x0100, 0x02ba]])
    expect(parseRanges('U+0131')).toEqual([[0x0131, 0x0131]])
    // `20??` is every codepoint sharing the high byte, not a literal `?`.
    expect(parseRanges('U+20??')).toEqual([[0x2000, 0x20ff]])
  })

  it('reads a comma list as separate ranges', () => {
    expect(parseRanges('U+0000-00FF, U+0131, U+2000-206F')).toEqual([
      [0x0000, 0x00ff],
      [0x0131, 0x0131],
      [0x2000, 0x206f],
    ])
  })
})
