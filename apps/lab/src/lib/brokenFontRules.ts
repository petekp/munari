// The broken font rule check — stops the lab's production build when its final CSS
// holds a `font` shorthand that browsers drop.
//
// A percentage in the shorthand can only be the font size, so only a line height or
// a family may follow it. A family cannot start with a digit or a function. A second
// size after the percentage therefore means the percentage was a stretch, which the
// shorthand takes only as a keyword.
//
// Lightning CSS 1.33.0 wrote five such rules into the deployed site (2026-12-23), and
// the tear-off planner's 232 px date showed at 16 px. Nothing failed: the source was
// valid, the dev server does not minify, and a browser drops the rule without a
// message. So this reads what the build writes, after the minifier.
//
// `vite.config.ts` owns keeping the rules valid. This only reports the ones that are not.

import type { Plugin } from 'vite'

interface BrokenFontRule {
  selector: string
  declaration: string
}

// Strings, comments, unquoted URLs and escapes are single tokens, so a brace or a
// semicolon inside one does not end a rule.
const CSS_TOKENS = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\((?!\s*["'])(?:\\[\s\S]|[^)\\])*\)|\\[\s\S]|[{};]|[^{};"'\\/u]+|[\s\S]/gi
const QUOTED = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g
const FONT_SHORTHAND = /^font\s*:/i
// `var()` may hold a family, so `62% var(--family)` passes.
const PERCENTAGE_BEFORE_SIZE = /[\s:][\d.]+%\s+(?:[\d.]|(?!var\()[a-z-]+\(|(?:(?:x{1,3}-)?(?:small|large)|medium|smaller|larger|math)(?![\w-]))/i

export function brokenFontRulesIn(css: string): BrokenFontRule[] {
  const broken: BrokenFontRule[] = []
  const selectors: string[] = []
  let text = ''
  const endDeclaration = () => {
    const declaration = text.trim()
    if (FONT_SHORTHAND.test(declaration) && PERCENTAGE_BEFORE_SIZE.test(declaration.replace(QUOTED, '""')))
      broken.push({ selector: selectors.join(' '), declaration })
    text = ''
  }
  for (const [token] of css.matchAll(CSS_TOKENS)) {
    if (token === '{') {
      selectors.push(text.trim())
      text = ''
    } else if (token === ';') {
      endDeclaration()
    } else if (token === '}') {
      endDeclaration()
      selectors.pop()
    } else if (!token.startsWith('/*')) {
      text += token
    }
  }
  return broken
}

export function rejectBrokenFontRules(): Plugin {
  return {
    name: 'munari-broken-font-rules',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const found = Object.values(bundle).flatMap((output) => {
          if (output.type !== 'asset' || !output.fileName.endsWith('.css')) return []
          const css = output.source instanceof Uint8Array ? new TextDecoder().decode(output.source) : output.source
          return brokenFontRulesIn(css).map(({ selector, declaration }) => `  ${output.fileName}: ${selector} { ${declaration} }`)
        })
        if (found.length === 0) return
        this.error(
          `Browsers drop a font shorthand that has a percentage before the size:\n${found.join('\n')}\n` +
            'Set font-stretch on its own, outside the shorthand. If the source already does, the minifier merged it: see separateFontStretch in apps/lab/vite.config.ts.',
        )
      },
    },
  }
}
