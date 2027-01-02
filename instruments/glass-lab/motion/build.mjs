// Glass recordings — build self-contained players outside the lab's module graph.
// Try live uses the same source as the lab. Recorded frames stay fixed across builds.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { build } from 'vite'
const root = import.meta.dirname
const out = path.resolve(root, '../../../.scratch/glass-players')
const recording = (name) => gunzipSync(readFileSync(path.join(root, name + '.json.gz'))).toString('utf8')
const result = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    target: 'esnext',
    write: false,
    modulePreload: false,
    assetsInlineLimit: 100000,
    cssCodeSplit: false,
    rolldownOptions: { input: path.join(root, 'Review.tsx'), output: { codeSplitting: false, format: 'es' } },
  },
})
const files = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
const scripts = files.filter((f) => f.type === 'chunk')
if (scripts.length !== 1 || files.some((f) => f.type === 'asset' && !f.fileName.endsWith('.css')))
  throw Error('The review page must run offline')
const css = files
  .filter((f) => f.fileName.endsWith('.css'))
  .map((f) => f.source)
  .join('\n')
const js = scripts[0].code.replace(/<\/script/gi, '<\\/script')
const motion = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Glass controls · Munari</title>
<style>html,body,#root{height:100%;margin:0;background:#121315}*{box-sizing:border-box}svg,img{display:block}${css}</style><body><div id="root"></div>
<script type="application/json" id="film">${recording('press')}</script><script type="module">${js}</script></body></html>`
const template = readFileSync(path.join(root, 'first-contact.html'), 'utf8')
mkdirSync(out, { recursive: true })
writeFileSync(path.join(out, 'Reentry.html'), motion)
writeFileSync(
  path.join(out, 'FirstContact.html'),
  template.replace('__FILM__', () => recording('launch')),
)
console.log('Wrote Reentry.html and FirstContact.html in', out)
