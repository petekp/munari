// Pure-Node SSR probes for built clean-room consumer packages (`renderToString`).
//
// Builds Vite SSR bundles for `/gpu` (S1) and root Three `.` (S4), runs
// `react-dom/server` in a bare Node process with zero DOM globals, asserts
// zero React SSR warnings or throws, and writes `dist/ssr.html` for hydration.
//
// Ownership: `instruments/consumer-smoke/` SSR + hydration verification.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function runSsrScript(appDir, entryFile, snippet, htmlOutPath, runCmd, must) {
  must(runCmd(appDir, 'npx', ['--no-install', 'vite', 'build', '--ssr', 'src/App.tsx', '--outDir', 'dist-ssr'], `SSR build ${path.basename(appDir)}`))
  const builtEntry = readdirSync(path.join(appDir, 'dist-ssr')).find((f) => f.startsWith('App.'))
  if (!builtEntry) {
    throw new Error(`Missing SSR bundle in ${appDir}/dist-ssr`)
  }
  const checkPath = path.join(appDir, entryFile)
  writeFileSync(
    checkPath,
    `import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { App } from './dist-ssr/${builtEntry}'

assert.equal('document' in globalThis, false, 'SSR probe must run in pure Node without DOM globals')
const msgs = []
const origErr = console.error
const origWarn = console.warn
console.error = (...a) => { msgs.push(a.map(String).join(' ')); origErr(...a) }
console.warn = (...a) => { msgs.push(a.map(String).join(' ')); origWarn(...a) }

const html = renderToString(createElement(App))
assert.ok(html.includes(${JSON.stringify(snippet)}), 'SSR HTML missing expected marker')
assert.equal(msgs.length, 0, 'SSR produced console warnings/errors: ' + msgs.join(' | '))
${
  htmlOutPath
    ? `const tpl = readFileSync(${JSON.stringify(path.join(appDir, 'dist/index.html'))}, 'utf8')
writeFileSync(${JSON.stringify(htmlOutPath)}, tpl.replace('<div id="root"></div>', '<div id="root">' + html + '</div>'), 'utf8')`
    : ''
}
`,
    'utf8',
  )
  must(runCmd(appDir, 'node', [checkPath], `pure-Node SSR renderToString (${path.basename(appDir)})`))
}

export function runPureNodeSsrChecks(s1Dir, s4Dir, runCmd, must) {
  const s1SsrHtml = path.join(s1Dir, 'dist/ssr.html')
  runSsrScript(s1Dir, 'ssr-check.mjs', 'Retained state', s1SsrHtml, runCmd, must)
  runSsrScript(s4Dir, 'ssr-check.mjs', 'Toggle Three', null, runCmd, must)
  const html = readFileSync(s1SsrHtml, 'utf8')
  if (!html.includes('data-gpu-page-slot')) {
    throw new Error('Expected S1 SSR markup to contain [data-gpu-page-slot]')
  }
  return { s1SsrBytes: html.length, s4SsrOk: true }
}
