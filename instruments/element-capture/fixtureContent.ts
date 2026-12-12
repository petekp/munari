// element-capture fixture content — the targets main.ts cannot write as
// static markup: CandidateCopy's code block, tokenized by the scene's own
// scanner, and CMS-like articles at several sizes for the build-time rows.

import { tokenize } from '../../apps/lab/src/scenes/candidates/candidateTokens'

// CandidateCopy.tsx's SNIPPET, tokenized by the scene's own scanner.
const SNIPPET = `<SurfaceCanvas />

<Surface inScene={selected}>
  <Card />
</Surface>`

function mountCodeBlock(): void {
  const holder = document.querySelector('[data-ec-code-holder]')
  if (!holder) throw new Error('The fixture has no code holder')
  const pre = document.createElement('pre')
  pre.className = 'cand-code'
  pre.setAttribute('data-ec-target', 'candidate-code')
  const code = document.createElement('code')
  for (const token of tokenize(SNIPPET)) {
    const span = document.createElement('span')
    span.setAttribute('data-tok', token.kind)
    span.textContent = token.text
    code.append(span)
  }
  pre.append(code)
  holder.append(pre)
}

const WORDS = 'the quick archive returns every listing with its photographs mileage and service record before the auction closes on friday'.split(' ')
const phrase = (seed: number, length: number) => Array.from({ length }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(' ')

/** A CMS-like article: headings, prose with links and inline code, lists and quotes. About 16 elements per section. */
function cmsArticle(sections: number, label: string): HTMLElement {
  const article = document.createElement('article')
  article.className = 'cms'
  article.setAttribute('data-ec-target', label)
  for (let s = 0; s < sections; s++) {
    article.insertAdjacentHTML('beforeend',
      `<h3>${phrase(s, 4)}</h3>` +
      `<p>${phrase(s + 1, 9)} <a href="#s${s}">${phrase(s + 2, 2)}</a> ${phrase(s + 3, 6)} <code>lot_${s}</code> <em>${phrase(s + 4, 3)}</em> <strong>${phrase(s + 5, 2)}</strong>.</p>` +
      `<ul><li>${phrase(s + 6, 5)}</li><li>${phrase(s + 7, 4)} <a href="#">${phrase(s, 1)}</a></li><li>${phrase(s + 8, 6)}</li></ul>` +
      `<blockquote><p>${phrase(s + 9, 12)}</p></blockquote>`)
  }
  return article
}

const CMS_SECTIONS = [4, 32, 128, 512]

export function mountFixture(): void {
  mountCodeBlock()
  document.querySelector('[data-ec-cms-visible]')?.append(cmsArticle(CMS_SECTIONS[0] ?? 4, 'cms-visible'))
  const offstage = document.querySelector('[data-ec-cms-offstage]')
  for (const sections of CMS_SECTIONS) offstage?.append(cmsArticle(sections, `cms-${sections}`))
}

