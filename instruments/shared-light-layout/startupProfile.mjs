import path from 'node:path'

import { installStartupProfile } from './startupTimeline.mjs'

// Apply these observation points only to the diagnostic bundle. A changed stage
// must fail the diagnostic build instead of silently dropping timing evidence.
export function startupProfile(dist, preloadTrial = false) {
  const trace = 'window.materialStartup'
  const note = (name, data = '{}') => trace + '?.mark(' + JSON.stringify(name) + ',' + data + ');'
  const before = (target, insert) => [target, insert + '\n' + target]
  const after = (target, insert) => [target, target + '\n' + insert]
  const patches = new Map([
    [
      path.join(dist, 'core/src/paint/rasterizedSource.js'),
      [
        after('const canvas = body.canvas;', note('source.created', '{source:body.sourceId,width,height}')),
        before(
          'const image = await rasterize(element, scaleX, scaleY);',
          note('raster.begin', '{source:body.sourceId,read}'),
        ),
        after(
          'const image = await rasterize(element, scaleX, scaleY);',
          note('raster.decoded', '{source:body.sourceId,read}'),
        ),
      ],
    ],
    [
      path.join(dist, 'core/src/paint/domTextureSource.js'),
      [after('currentPaint = receipt;', note('paint.usable', '{source:sourceId,generation,read:receipt.read}'))],
    ],
    [
      path.join(dist, 'gpu/gpuGeometry.js'),
      [
        before(
          'device.queue.copyExternalImageToTexture({ source: source.canvas }, {',
          note('upload.begin', '{source:source.sourceId,generation,read}'),
        ),
        after('rd = read;', note('upload.end', '{source:source.sourceId,generation,read}')),
      ],
    ],
    [
      path.join(dist, 'gpu/finishLookup.js'),
      [
        before(
          'const base = await loadFinishManifest(kind);',
          note('finish.request', '{request:window.materialStartup.id(request),kind}'),
        ),
        after(
          'const base = await loadFinishManifest(kind);',
          note('finish.manifest', '{request:window.materialStartup.id(request),kind}'),
        ),
        after(
          'request.material = next;',
          note(
            'finish.instance',
            '{request:window.materialStartup.id(request),material:window.materialStartup.id(next)}',
          ),
        ),
        after(
          'active = next;',
          note('finish.ready', '{request:window.materialStartup.id(request),material:window.materialStartup.id(next)}'),
        ),
        [
          'pipelineFor: (colorWrite) => active?.pipelineFor(colorWrite) ?? null,',
          'pipelineFor: (colorWrite) => {const p=active?.pipelineFor(colorWrite)??null;window.materialStartup?.using(p,active);return p},',
        ],
      ],
    ],
    [
      path.join(dist, 'gpu/manifest.js'),
      [
        before(
          'return material;',
          note(
            'material.bound',
            '{material:window.materialStartup.id(material),buffer:window.materialStartup.id(customBuffer),manifest:manifest.name}',
          ),
        ),
        after(
          'const [color, warm] = await Promise.all([makePipeline(true), makePipeline(false)]);',
          trace + '?.pair(color,warm);',
        ),
        before(
          'const pipePromise = hasStatic ?',
          note('material.prepare', '{manifest:manifest.name,buffer:window.materialStartup.id(customBuffer),hasStatic}'),
        ),
        before(
          'customBindGroup = group1.bindGroup;',
          note('material.staticReady', '{manifest:manifest.name,buffer:window.materialStartup.id(customBuffer)}'),
        ),
      ],
    ],
    [
      path.join(dist, 'gpu/webgpu.js'),
      [
        after('render(items, frameCtx) {', trace + '?.frame();'),
        before('pass.drawIndexed(item.geometry.indexCount);', trace + '?.encoded(item,pipe);'),
        [
          'gpuTimer.resolve(encoder);\n\t\t\tdevice.queue.submit([encoder.finish()]);',
          'gpuTimer.resolve(encoder);const commands=encoder.finish();window.materialStartup?.submit("begin");device.queue.submit([commands]);window.materialStartup?.submit("end");',
        ],
      ],
    ],
    [
      path.join(dist, 'gpu/surfaceTick.js'),
      [before('recordPassEvidence(tick, tex, receipt);', trace + '?.receipt(tick,tex,cardItem,receipt,shown);')],
    ],
    [
      path.join(import.meta.dirname, 'main.mjs'),
      [
        before('const params = new URLSearchParams', note('entry.running')),
        before('current = studio.show(mode)', note('workspace.request', '{mode}')),
        before(
          'const body = JSON.stringify({ ...result, seq, name, finished })',
          `if(params.get('check')==='material-cost' && params.has('startup')) result.profile={run:params.get('runId'),arm:params.get('startup'),preloaded:${preloadTrial} && params.get('startupPreload')==='1',trace:window.materialStartup?.snapshot()??null,control:window.materialStartup?null:window.materialStartupResources?.()}`,
        ),
      ],
    ],
    [
      path.join(import.meta.dirname, 'workspace.tsx'),
      [
        after('session.firstSceneAt ??= performance.now()', trace + '?.accepted(name,session.firstSceneAt)'),
        after('session.renderer = renderer', note('renderer.ready', '{fallback:renderer.isFallbackAdapter}')),
      ],
    ],
  ])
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
      const edits = patches.get(id)
      if (!edits) return
      for (const [needle, replacement] of edits) {
        if (source.split(needle).length !== 2) throw Error('Startup observation point changed: ' + id + ' / ' + needle)
        source = source.replace(needle, () => replacement)
      }
      seen.add(id)
      return source
    },
    generateBundle() {
      for (const id of patches.keys()) if (!seen.has(id)) throw Error('Missing startup trace module: ' + id)
    },
  }
}
