// Startup profile source patches — the observation points the shared-light-layout
// fixture inserts to record Safari's material startup on the navigation clock.
// The diagnostic build must fail when a stage changes, so each marker is exact
// and sourcePatches.test.ts checks it against a fresh build of the package it
// patches. The files below live under packages/react/dist, and
// startupProfile.mjs maps a staged MUNARI_DIST onto that path.
// Context: { preloadTrial }.
const DIST = 'packages/react/dist/'
const FIXTURE = 'instruments/shared-light-layout/'
const probe = 'shared-light-layout-startup'
const trace = 'window.materialStartup'
const note = (name, data = '{}') => trace + '?.mark(' + JSON.stringify(name) + ',' + data + ');'
const before = (marker, insert) => ({ marker, replacement: insert + '\n' + marker })
const after = (marker, insert) => ({ marker, replacement: marker + '\n' + insert })
const edit = (item) => (Array.isArray(item) ? { marker: item[0], replacement: item[1] } : item)
const patch = (file, edits) => ({ probe, file, edits: edits.map(edit) })

export const sourcePatches = [
  patch(DIST + 'core/src/paint/rasterizedSource.js', [
    after('const canvas = body.canvas;', note('source.created', '{source:body.sourceId,width,height}')),
    before(
      'const image = await rasterize(body.frame, scaleX, scaleY, { selection });',
      note('raster.begin', '{source:body.sourceId,read}'),
    ),
    after(
      'const image = await rasterize(body.frame, scaleX, scaleY, { selection });',
      note('raster.decoded', '{source:body.sourceId,read}'),
    ),
  ]),
  patch(DIST + 'core/src/paint/domTextureSource.js', [after('currentPaint = receipt;', note('paint.usable', '{source:sourceId,generation,read:receipt.read}'))]),
  patch(DIST + 'gpu/gpuGeometry.js', [
    before(
      'device.queue.copyExternalImageToTexture({ source: source.canvas }, {',
      note('upload.begin', '{source:source.sourceId,generation:paint.frame.generation,read:paint.read}'),
    ),
    after('uploadedPaint = paint;', note('upload.end', '{source:source.sourceId,generation:paint.frame.generation,read:paint.read}')),
  ]),
  patch(DIST + 'gpu/finishLookup.js', [
    after(
      'pending = request;',
      note('finish.request', '{request:window.materialStartup.id(request),kind}'),
    ),
    before(
      'next = createManifestMaterial(renderer',
      note('finish.manifest', '{request:window.materialStartup.id(request),kind:request.kind}'),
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
  ]),
  patch(DIST + 'gpu/manifest.js', [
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
      'const pipelines = compileManifestPipelines(renderer, manifest, {',
      note('material.prepare', '{manifest:manifest.name,buffer:window.materialStartup.id(customBuffer),hasStatic}'),
    ),
    before(
      'customBindGroup = group1.bindGroup;',
      note('material.staticReady', '{manifest:manifest.name,buffer:window.materialStartup.id(customBuffer)}'),
    ),
  ]),
  patch(DIST + 'gpu/webgpu.js', [
    after('render(items, frameCtx, onSubmitted) {', trace + '?.frame();'),
    [
      'device.queue.submit([encoder.finish()]);\n\t\t\t\t\tsubmitted = true;\n\t\t\t\t\tonSubmitted();',
      'const commands=encoder.finish();window.materialStartup?.submit("begin");device.queue.submit([commands]);submitted = true;window.materialStartup?.submit("end");\n\t\t\t\t\tonSubmitted();',
    ],
  ]),
  patch(DIST + 'gpu/webgpuDraws.js', [before('pass.drawIndexed(count, 1, first);', trace + '?.encoded(item,pipe);')]),
  patch(DIST + 'gpu/surfaceTick.js', [before('recordPassEvidence(tick, tex, receipt);', trace + '?.receipt(tick,tex,cardItem,receipt,shown);')]),
  patch(FIXTURE + 'main.mjs', [
    before('const params = new URLSearchParams', note('entry.running')),
    before('current = studio.show(mode)', note('workspace.request', '{mode}')),
    {
      marker: 'const body = JSON.stringify({ ...result, seq, name, finished })',
      replacementFor: (context) =>
        `if(params.get('check')==='material-cost' && params.has('startup')) result.profile={run:params.get('runId'),arm:params.get('startup'),preloaded:${context.preloadTrial} && params.get('startupPreload')==='1',trace:window.materialStartup?.snapshot()??null,control:window.materialStartup?null:window.materialStartupResources?.()}\nconst body = JSON.stringify({ ...result, seq, name, finished })`,
    },
  ]),
  patch(FIXTURE + 'workspace.tsx', [
    after('session.firstSceneAt ??= performance.now()', trace + '?.accepted(name,session.firstSceneAt)'),
    after('session.renderer = renderer', note('renderer.ready', '{fallback:renderer.isFallbackAdapter}')),
  ]),
]
