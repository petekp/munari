import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import { brokenFontRulesIn, rejectBrokenFontRules } from './brokenFontRules'

describe('brokenFontRulesIn', () => {
  it.each([
    'font:900 62% 232px/.8 Archivo,sans-serif',
    'font:800 72% 30px/1 Archivo,sans-serif',
    'font:900 62% 34px/1 Archivo,sans-serif',
    'font:800 70% 30px/1 Archivo,sans-serif',
    'font:650 112% clamp(2.5rem,4vw,3.75rem)/.96 Archivo,system-ui,sans-serif',
    'font:75% .8rem Archivo',
    'font:75% medium Archivo',
    'font:italic 900 62.5% 120%/1 Archivo!important',
  ])('reports %s', (declaration) => {
    expect(brokenFontRulesIn(`.a{color:red;${declaration}}`)).toEqual([{ selector: '.a', declaration }])
  })

  it.each([
    'font:62% Archivo',
    'font:900 62%/1 Archivo',
    'font:62% / 1.2 Archivo',
    'font:900 120%/1.2 "62% 20px",serif',
    'font:62% var(--family)',
    'font:62% Mediumish,serif',
    'font:condensed 900 20px/1 Archivo',
    'font:900 calc(62% + 2px)/1 Archivo',
    'font:900 20px/120% Archivo',
    'font:inherit',
    'font-stretch:62%',
    '--font:62% 20px Archivo',
    'background:url(data:image/svg+xml;font:62% 20px) 0 0/62% 20px',
    'content:"}font:62% 20px a;"',
  ])('accepts %s', (declaration) => {
    expect(brokenFontRulesIn(`.a{${declaration};color:red}`)).toEqual([])
  })

  it('names the rule that holds each declaration', () => {
    const css = '.w-\\[62\\%\\]{color:red}/* { */@media (width>40rem){.a,.b:hover{font:62% 20px x}}.c{font:62% 20px y}'
    expect(brokenFontRulesIn(css)).toEqual([
      { selector: '@media (width>40rem) .a,.b:hover', declaration: 'font:62% 20px x' },
      { selector: '.c', declaration: 'font:62% 20px y' },
    ])
  })
})

describe('rejectBrokenFontRules', () => {
  const buildWith = (css: string) =>
    build({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        { name: 'fixture', resolveId: (id) => id, load: (id) => (id === '/entry.js' ? 'import "/page.css"' : css) },
        rejectBrokenFontRules(),
      ],
      build: { write: false, rolldownOptions: { input: '/entry.js' } },
    })

  it('stops a build whose minifier merges font-stretch into the shorthand', async () => {
    await expect(buildWith('.date { font: 900 232px/0.8 Archivo; font-stretch: 62% }')).rejects.toThrow(
      /\.css: \.date \{ font:900 62% 232px\/\.8 Archivo \}/,
    )
  })

  it('lets a build with a percentage font size through', async () => {
    await expect(buildWith('.date { font: 900 62%/0.8 Archivo }')).resolves.toBeDefined()
  })
})
