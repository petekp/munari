// Performance probe — observer patches for the snapdom capture engine files (see ../sourcePatches.mjs).
import { probe, captureIdentity, stagesOn, captureStorageOn, gated, fullCacheDrawObservation } from './patchHelpers.mjs'

// ── performance observer ────────────────────────────────────────────

export const observerCapturePatches = [
  {
    probe,
    file: 'packages/core/src/paint/captureMemory.ts',
    edits: [
      {
        marker: "captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'",
        replacementFor: ({ captureStorage }) => `captureMemory = ${JSON.stringify(captureStorage)}`,
        when: captureStorageOn,
      },
    ],
  },
  {
    probe,
    file: 'packages/react/src/snapdom.ts',
    edits: [
      ...gated(stagesOn, [
        {
          marker: 'const capturePlugins = [fontPlugin, frameSplitPlugin, fieldPlugin, inputHeightPlugin]',
          replacement: `
const perfCaptures=new WeakMap<Element,{id:number;sourceId:number|null;read:number|null;started:number;firstCloneAt?:number;lastCloneAt?:number;beforeRenderAt?:number}>();
const perfFirstPlugin: SnapdomPlugin={name:'munari-perf-first',pure:true,
  afterClone(context){const capture=perfCaptures.get(context.element);if(!capture)return;capture.firstCloneAt=performance.now();window.__munariPerf.stage(capture,'clonePreparationWall',capture.firstCloneAt-capture.started)},
  beforeRender(context){const capture=perfCaptures.get(context.element);if(!capture)return;capture.beforeRenderAt=performance.now();window.__munariPerf.stage(capture,'cloneToRenderWall',capture.beforeRenderAt-(capture.lastCloneAt??capture.started))},
};
const perfLastPlugin: SnapdomPlugin={name:'munari-perf-last',pure:true,
  afterClone(context){const capture=perfCaptures.get(context.element);if(!capture)return;capture.lastCloneAt=performance.now();window.__munariPerf.stage(capture,'afterCloneHooksWall',capture.lastCloneAt-(capture.firstCloneAt??capture.started))},
  afterRender(context){const capture=perfCaptures.get(context.element);if(capture)window.__munariPerf.stage(capture,'renderWall',performance.now()-(capture.beforeRenderAt??capture.started))},
};
const capturePlugins=[perfFirstPlugin,fontPlugin,frameSplitPlugin,fieldPlugin,inputHeightPlugin,perfLastPlugin]`,
        },
        {
          marker: '  const capture = await snapdom(element, {',
          replacement: `  const perfCapture=window.__munariPerf.beginCapture(element);
  perfCaptures.set(element,perfCapture);
  try {
  const capture = await snapdom(element, {`,
        },
        {
          marker: '  for (const warning of capture.warnings',
          replacement: `  window.__munariPerf.stage(perfCapture,'snapdomWall',performance.now()-perfCapture.started);
  for (const warning of capture.warnings`,
        },
        {
          marker: '  const url = capture.toRaw()',
          replacement: `  const perfRawStarted=performance.now(),perfRaw=capture.toRaw();
  window.__munariPerf.stage(perfCapture,'toRawSync',performance.now()-perfRawStarted);
  const perfInspectStarted=performance.now();
  const perfSVG=decodeURIComponent(perfRaw.slice(perfRaw.indexOf(',')+1));
  const perfFaces=[...perfSVG.matchAll(/@font-face\\s*\\{[^}]*\\}/g)];
  const perfFamilies=[...new Set(perfFaces.flatMap(face=>{const family=face[0].match(/font-family\\s*:\\s*([^;}]+)/);return family?[family[1].trim()]:[]}))];
  window.__munariPerf.record('capturePayload',{captureId:perfCapture.id,sourceId:perfCapture.sourceId,read:perfCapture.read,encodedPayloadChars:perfRaw.length,svgChars:perfSVG.length,fontFaces:perfFaces.length,fontFamilies:perfFamilies});
  window.__munariPerf.stage(perfCapture,'payloadInspectionSync',performance.now()-perfInspectStarted);
  const url = perfRaw`,
        },
        {
          marker: '  const normalized = layout ? normalizeRegionLayout(url, layout, capture.meta) : null',
          replacement: `  const perfNormalizeStarted=performance.now();
  const normalized = layout ? normalizeRegionLayout(url, layout, capture.meta) : null`,
        },
        {
          marker: '  if (decodeFull) {',
          replacement: `  window.__munariPerf.stage(perfCapture,'normalizeSvgSync',performance.now()-perfNormalizeStarted)
  const perfDecodeStarted=performance.now()
  if (decodeFull) {`,
        },
        {
          marker: '  image.width = width',
          replacement: `  window.__munariPerf.stage(perfCapture,decodeFull?'fullCapturePreparationWall':'imagePreparationWall',performance.now()-perfDecodeStarted)
  image.width = width`,
        },
        {
          marker: `    image.src = normalized
      ? \`data:image/svg+xml;charset=utf-8,\${encodeURIComponent(new XMLSerializer().serializeToString(normalized))}\`
      : url
    await image.decode()`,
          replacement: `    const perfFreshSerializeStarted=performance.now()
    const perfFreshSvg=normalized?new XMLSerializer().serializeToString(normalized):null
    if(normalized)window.__munariPerf.stage(perfCapture,'freshSvgSerializeSync',performance.now()-perfFreshSerializeStarted)
    const perfFreshSourceStarted=performance.now()
    image.src=perfFreshSvg===null?url:\`data:image/svg+xml;charset=utf-8,\${encodeURIComponent(perfFreshSvg)}\`
    window.__munariPerf.stage(perfCapture,'freshSvgSourceAssignSync',performance.now()-perfFreshSourceStarted)
    const perfFreshDecodeStarted=performance.now()
    const perfFreshDecoding=image.decode()
    window.__munariPerf.stage(perfCapture,'freshImageDecodeCallSync',performance.now()-perfFreshDecodeStarted)
    await perfFreshDecoding
    window.__munariPerf.stage(perfCapture,'freshImageDecodeWall',performance.now()-perfFreshDecodeStarted)`,
        },
        {
          marker: '  return image\n}',
          replacement: `  window.__munariPerf.record('rasterizerOutput',{captureId:perfCapture.id,sourceId:perfCapture.sourceId,read:perfCapture.read,outputType:'decoded-image',width:image.width,height:image.height});
  return image
  }finally{perfCaptures.delete(element)}
}`,
        },
      ]),
      {
        marker: '  const capture = await snapdom(element, {',
        replacementFor: ({ captureStages }) => `  window.__munariPerf.record('captureRegion',{${captureStages ? captureIdentity : ''}clipped:Boolean(options.clip),cssArea:box.width*box.height});
  const capture = await snapdom(element, {`,
      },
      {
        marker: '  return image\n',
        replacementFor: ({ captureStages }) => `  window.__munariPerf.record('captureRaster',{${captureStages ? captureIdentity : ''}width:image.width,height:image.height});
  return image
`,
      },
    ],
  },
  {
    probe,
    file: 'packages/react/src/snapdomInputSvg.ts',
    edits: [
      ...gated(stagesOn, [
        {
          marker: 'height: number): Promise<HTMLImageElement> {',
          replacement: 'height: number, perfSvgIdentity?: {sourceId:number|null;read:number|null}): Promise<HTMLImageElement> {',
        },
        {
          marker: '    render(next: string) {',
          replacement: '    render(next: string) {\n      const perfSvgIdentity=window.__munariPerf.identityFor(field)',
        },
        {
          marker: '    blank() {',
          replacement: '    blank(perfSvgIdentity: {sourceId:number|null;read:number|null} = window.__munariPerf.identityFor(field)) {',
        },
        {
          marker: 'height: number) => {',
          replacement: 'height: number, perfSvgIdentity?: {sourceId:number|null;read:number|null}) => {',
        },
        {
          marker: 'decodeBlankInput(document, inputs.indexOf(input), width, height)',
          replacement: 'decodeBlankInput(document, inputs.indexOf(input), width, height, perfSvgIdentity)',
        },
        {
          marker: '  const blank = document.cloneNode(true)',
          replacement: '  const perfBlankDocumentStarted=performance.now()\n  const blank = document.cloneNode(true)',
        },
        {
          marker: '\n  return decodeInputSvg(blank, width, height)',
          replacement: `
  window.__munariPerf.record('captureStage',{...perfSvgIdentity,stage:'inputBlankDocumentSync',ms:performance.now()-perfBlankDocumentStarted})
  return decodeInputSvg(blank, width, height)`,
        },
        {
          marker: '  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(document))}`',
          replacement: `  const perfSerializeStarted=performance.now();
  image.src = \`data:image/svg+xml;charset=utf-8,\${encodeURIComponent(new XMLSerializer().serializeToString(document))}\`;
  window.__munariPerf.record('captureStage',{...perfSvgIdentity,stage:'reusedSvgSerializeSync',ms:performance.now()-perfSerializeStarted})`,
        },
        {
          marker: '  await image.decode()',
          replacement: `  const started=performance.now();
  await image.decode()
  window.__munariPerf.record('captureStage',{...perfSvgIdentity,stage:'inputSvgDecodeWall',ms:performance.now()-started})`,
        },
      ]),
      {
        marker: '      return decodeInputSvg(document, width, height)',
        replacementFor: ({ captureStages }) => `      return decodeInputSvg(document, width, height${captureStages ? ', perfSvgIdentity' : ''}).then((image) => {
        window.__munariPerf.record('reusedInputSvg',{width:image.width,height:image.height});
        window.__munariPerf.record('captureRaster',{width:image.width,height:image.height});
        return image
      })`,
      },
      {
        marker: '\n  return decodeInputSvg(blank, width, height)',
        replacementFor: ({ captureStages }) => `\n  return decodeInputSvg(blank, width, height${captureStages ? ', perfSvgIdentity' : ''}).then((image) => {
    window.__munariPerf.record('inputBlankDecode',{});
    window.__munariPerf.record('captureRaster',{width:image.width,height:image.height});
    return image
  })`,
      },
    ],
  },
  {
    probe,
    file: 'packages/react/src/snapdomInputRegions.ts',
    edits: [
      {
        marker: '      if (unchanged === count) return previous.serialized',
        replacement: `      if (unchanged === count) {
        window.__munariPerf.record('styleCacheHit',{properties:count})
        return previous.serialized
      }`,
      },
      {
        marker: "    const serialized = parts.join(';')",
        replacement: `    const serialized = parts.join(';')
    window.__munariPerf.record('styleSerialization',{properties:count})`,
      },
      {
        marker: '      if (!invalidate && unchangedInput(state, value, scroll)) {',
        replacement: `      if (!invalidate && unchangedInput(state, value, scroll)) {
        window.__munariPerf.record('unchangedInputFrame',{});`,
      },
      ...gated(stagesOn, [
        {
          marker: '    void prepareInputTextPainter({',
          replacement: `    const perfTextPreparationIdentity=window.__munariPerf.identityFor(root)
    const perfTextPreparationStarted=performance.now()
    void prepareInputTextPainter({`,
        },
        {
          marker: '    }).then((painter) => {',
          replacement: `    }).then((painter) => {
      window.__munariPerf.record('captureStage',{...perfTextPreparationIdentity,stage:'preparation',ms:performance.now()-perfTextPreparationStarted})`,
        },
        {
          marker: '      const state = snapshot(field, sx, sy)',
          replacement: `      const perfSnapshotStarted=performance.now();
const state = snapshot(field, sx, sy)
window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'regionSnapshotSync',ms:performance.now()-perfSnapshotStarted})`,
        },
        {
          marker: 'regionContext.drawImage(image, x, y, image.width, image.height)',
          replacement: "{ const started=performance.now(); regionContext.drawImage(image, x, y, image.width, image.height); window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'regionSvgDrawSync',ms:performance.now()-started}) }",
        },
        {
          marker: 'context.drawImage(regionCanvas, left, top, width, height, left, top, width, height)',
          replacement: "{ const started=performance.now(); context.drawImage(regionCanvas, left, top, width, height, left, top, width, height); window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'regionCopySync',ms:performance.now()-started}) }",
        },
        {
          marker: 'context.drawImage(image, x, y, image.width, image.height)',
          replacement: "{ const started=performance.now(); context.drawImage(image, x, y, image.width, image.height); window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'gpuRegionDrawSync',ms:performance.now()-started}) }",
        },
        fullCacheDrawObservation,
      ]),
    ],
  },
]
