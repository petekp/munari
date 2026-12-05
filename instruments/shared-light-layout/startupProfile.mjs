import path from 'node:path'

import { applySourcePatches, patchesForFile } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { installStartupProfile } from './startupTimeline.mjs'

// Apply these observation points only to the diagnostic bundle. A changed stage
// must fail the diagnostic build instead of silently dropping timing evidence.
export function startupProfile(dist, preloadTrial = false) {
  const stagedDist = path.resolve(dist)
  const packageDist = path.resolve(import.meta.dirname, '../../packages/react/dist')
  const seen = new Set()
  return {
    name: 'opaque-startup-profile',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        const scripts = [
          { tag: 'script', children: '(' + installStartupProfile.toString() + ')()', injectTo: 'head-prepend' },
        ]
        if (!preloadTrial) return scripts
        const chunks = Object.values(context.bundle ?? {}).filter((chunk) => chunk.type === 'chunk')
        const urls = ['staticTextures', 'softboxTableData', 'ltc64Half'].map((name) => {
          const matches = chunks.filter((chunk) => chunk.name === name)
          if (matches.length !== 1) throw Error('Expected one lighting asset for ' + name)
          return '/' + matches[0].fileName
        })
        const preload = function (urls) {
          if (new URLSearchParams(location.search).get('startupPreload') !== '1') return
          for (const href of urls) {
            const link = document.createElement('link')
            link.rel = 'modulepreload'
            link.href = href
            link.crossOrigin = 'anonymous'
            document.head.append(link)
          }
        }
        scripts.push({
          tag: 'script',
          children: '(' + preload.toString() + ')(' + JSON.stringify(urls) + ')',
          injectTo: 'head-prepend',
        })
        return scripts
      },
    },
    transform(source, id) {
      const file = id.split('?')[0]
      const target = file.startsWith(stagedDist + path.sep) ? path.join(packageDist, path.relative(stagedDist, file)) : file
      const patched = applySourcePatches(sourcePatches, target, source, { preloadTrial })
      if (patched === null) return
      for (const patch of patchesForFile(sourcePatches, target)) seen.add(patch.file)
      return patched
    },
    generateBundle() {
      for (const patch of sourcePatches) if (!seen.has(patch.file)) throw Error('Missing startup trace module: ' + patch.file)
    },
  }
}
