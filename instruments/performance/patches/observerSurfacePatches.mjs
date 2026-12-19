// Performance probe — observer patches for background, input text, the native route and the source runtime (see ../sourcePatches.mjs).
import { probe, stagesOn, routeTimingOn, gated } from './patchHelpers.mjs'

export const observerSurfacePatches = [
  {
    probe,
    file: 'packages/react/src/snapdomFullBackground.ts',
    edits: [
      {
        marker: '  let frame: BackgroundFrame | null = null',
        replacement: '  const perfReusedBackgrounds=new WeakSet<HTMLImageElement>()\n  let frame: BackgroundFrame | null = null',
      },
      {
        marker: '          images.set(image, frame)',
        replacement: '          perfReusedBackgrounds.add(image)\n          images.set(image, frame)',
      },
      {
        marker: '        pending = backgroundCanvas',
        replacement: `        pending = backgroundCanvas
        window.__munariPerf.record('fullBackgroundPreparation',{...window.__munariPerf.identityFor(root),pixelBytes:width*height*4})`,
      },
      {
        marker: '        const backgroundImage = await decodeImage(svgUrl(split.background), width, height)',
        replacement: `        const backgroundImage = await decodeImage(svgUrl(split.background), width, height)
        window.__munariPerf.record('captureRaster',{width:backgroundImage.width,height:backgroundImage.height})`,
      },
      {
        marker: '      images.delete(image)',
        replacement: `      window.__munariPerf.record('fullBackgroundComposite',{...window.__munariPerf.identityFor(root),reused:perfReusedBackgrounds.has(image),pixelBytes:background.canvas.width*background.canvas.height*4})
      images.delete(image)`,
      },
      ...gated(stagesOn, [
        {
          marker: '  const content = retainedContentRoot(root)',
          replacement: `  const perfSplitIdentity=window.__munariPerf.identityFor(root)
  const perfSplitStage=<T>(stage:string,operation:()=>T):T=>{
    const started=performance.now()
    try { return operation() }
    finally { window.__munariPerf.record('captureStage',{...perfSplitIdentity,stage,ms:performance.now()-started}) }
  }
  const content = perfSplitStage('fullBackgroundContentRootSync',()=>retainedContentRoot(root))`,
        },
        { marker: 'parseSvg(url)', replacement: "perfSplitStage('fullBackgroundParseSvgSync',()=>parseSvg(url))" },
        {
          marker: 'capturedRoot(background, content)',
          replacement: "perfSplitStage('fullBackgroundRootLookupSync',()=>capturedRoot(background, content))",
        },
        {
          marker: 'retainedChain(retained, background)',
          replacement: "perfSplitStage('fullBackgroundRootLookupSync',()=>retainedChain(retained, background))",
        },
        {
          marker: 'selectedRules(background, retained, chain)',
          replacement: "perfSplitStage('fullBackgroundSelectRulesSync',()=>selectedRules(background, retained, chain))",
        },
        {
          marker: 'serializer.serializeToString(background)',
          replacement: "perfSplitStage('fullBackgroundSerializeBackgroundSync',()=>serializer.serializeToString(background))",
        },
        {
          marker: 'background.cloneNode(true)',
          replacement: "perfSplitStage('fullBackgroundCloneSync',()=>background.cloneNode(true))",
        },
        {
          marker: 'capturedRoot(foreground, content)',
          replacement: "perfSplitStage('fullBackgroundRootLookupSync',()=>capturedRoot(foreground, content))",
        },
        {
          marker: 'chainIsIndependent(chain, retained, rules)',
          replacement: "perfSplitStage('fullBackgroundEligibilitySync',()=>chainIsIndependent(chain, retained, rules))",
        },
        {
          marker: 'fullRootViewport(svg, resolvedStyle(retained, rules.get(retained) ?? []))',
          replacement: "perfSplitStage('fullBackgroundEligibilitySync',()=>fullRootViewport(svg, resolvedStyle(retained, rules.get(retained) ?? [])))",
        },
        {
          marker: 'serializer.serializeToString(foreground)',
          replacement: "perfSplitStage('fullBackgroundSerializeForegroundSync',()=>serializer.serializeToString(foreground))",
        },
        {
          marker: 'backgroundKey(background, chain)',
          replacement: "perfSplitStage('fullBackgroundKeySync',()=>backgroundKey(background, chain))",
        },
        {
          marker: `  retained.replaceChildren()
  removeUnreferencedMetadata(background, chain)
  for (const [property, value] of FOREGROUND_OVERRIDES) {
    front.style.setProperty(property, value, 'important')
  }`,
          replacement: `  perfSplitStage('fullBackgroundRewriteSync',()=>{
    retained.replaceChildren()
    removeUnreferencedMetadata(background, chain)
    for (const [property, value] of FOREGROUND_OVERRIDES) {
      front.style.setProperty(property, value, 'important')
    }
  })`,
        },
        {
          marker: '        const split = splitCapture(url, root)',
          replacement: `        const perfSplitStarted=performance.now()
        let split: ReturnType<typeof splitCapture>
        try { split = splitCapture(url, root) }
        finally { window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'fullBackgroundSplitSync',width,height,ms:performance.now()-perfSplitStarted}) }`,
        },
        {
          marker: '      context.drawImage(background.canvas, 0, 0, image.width, image.height)',
          replacement: `      const perfCompositeStarted=performance.now()
      context.drawImage(background.canvas, 0, 0, image.width, image.height)`,
        },
        {
          marker: '      images.delete(image)',
          replacement: `      window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'fullBackgroundCompositeSync',ms:performance.now()-perfCompositeStarted})
      images.delete(image)`,
        },
      ]),
    ],
  },
  {
    probe,
    file: 'packages/react/src/snapdomInputText.ts',
    edits: [
      ...gated(stagesOn, [
        {
          marker: '  blank(): Promise<HTMLImageElement>',
          replacement: '  blank(perfSvgIdentity?: {sourceId:number|null;read:number|null}): Promise<HTMLImageElement>',
        },
        {
          marker: 'export async function prepareInputTextPainter(options: InputTextPainterOptions): Promise<InputTextPainter | null> {',
          replacement: `export async function prepareInputTextPainter(options: InputTextPainterOptions): Promise<InputTextPainter | null> {
  const perfTextPreparationIdentity=window.__munariPerf.identityFor(options.root)`,
        },
        {
          marker: '    const image = await template.blank()',
          replacement: '    const image = await template.blank(perfTextPreparationIdentity)',
        },
      ]),
      {
        marker: '    const painter = createCertifiedPainter(options, paint, pixels, blank, ascent, descent, baseline, targetWidth, targetHeight)',
        replacement: `    const painter = createCertifiedPainter(options, paint, pixels, blank, ascent, descent, baseline, targetWidth, targetHeight)
    window.__munariPerf.record('preparedInputText',{})`,
      },
      ...gated(stagesOn, [
        {
          marker: '    paint(value: string) {',
          replacement: '    paint(value: string) {\n      const perfDirectInputStarted=performance.now()',
        },
      ]),
      {
        marker: '      return true\n    },\n    dispose() {',
        replacementFor: ({ captureStages }) => `      window.__munariPerf.record('directInputText',{painted:true})
      ${captureStages ? "window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(options.root),stage:'directInputTextSync',ms:performance.now()-perfDirectInputStarted})" : ''}
      return true
    },
    dispose() {`,
      },
    ],
  },
  {
    probe,
    file: 'packages/core/src/paint/rasterizedSource.ts',
    edits: [
      ...gated(stagesOn, [
        {
          marker: '      drawn = drawRaster(body, image, box, { store: askedFor, box: askedBox, density: [densityX, densityY] })',
          replacement: `      const perfDrawStarted=performance.now();
      drawn = drawRaster(body, image, box, { store: askedFor, box: askedBox, density: [densityX, densityY] })
      window.__munariPerf.record('captureStage',{stage:'sourceDrawSync',sourceId:body.sourceId,read,ms:performance.now()-perfDrawStarted})`,
        },
      ]),
    ],
  },
  {
    probe,
    file: 'apps/lab/src/scenes/controls/Controls.tsx',
    edits: [
      ...gated(stagesOn, [
        {
          marker: 'function ControlsHardware() {',
          replacement: "function ControlsHardware() { window.__munariPerf.record('componentRender',{component:'ControlsHardware'});",
        },
        {
          marker: '}) {\n  const box = useSurfaceAnchorBox()',
          replacement: `}) { window.__munariPerf.record('componentRender',{component:'PhysicalPiece'});
  const box = useSurfaceAnchorBox()`,
        },
      ]),
    ],
  },
  {
    probe,
    file: 'packages/react/src/primitives/surface/surfaceNativeRoute.ts',
    edits: gated(routeTimingOn, [
      { marker: '{ hostSpace, inHostSpace }', replacement: '{ hostSpace as measuredHostSpace, inHostSpace }' },
      {
        marker: 'step: (input, duties) => apply(input, duties, input.pointer),',
        replacement: `step: (input, duties) => {
      const perfStarted = performance.now();
      try { return apply(input, duties, input.pointer) }
      finally { window.__munariPerf.record('route', {ms:performance.now()-perfStarted,request:input.request,capable:input.capable,hearing:input.hearing,route}); }
    },`,
      },
      {
        marker: '  return controller\n}\n',
        replacement: `  return controller
}

function hostSpace(...args: Parameters<typeof measuredHostSpace>) {
  const started = performance.now();
  try { return measuredHostSpace(...args); }
  finally { window.__munariPerf.record('routeHostSpace', {ms:performance.now()-started}); }
}
`,
      },
    ]),
  },
  {
    probe,
    file: 'packages/react/src/primitives/surface/surfaceSourceRuntime.ts',
    edits: [
      { marker: '  createDomTextureSource,', replacement: '  createDomTextureSource, paintStats,' },
      {
        marker: 'texture.onUpdate = () => {',
        replacement: `texture.onUpdate = () => {
    window.__munariPerf.record('upload', {sourceId:source.sourceId,read:pendingUploadPaint?.read??-1,generation:pendingUploadPaint?.frame.generation??-1,version:texture?.version,width:source.canvas.width,height:source.canvas.height});`,
      },
      { marker: 'source.dispose()', replacement: 'window.__munariPerf.sources.delete(source.sourceId); source.dispose()' },
      {
        marker: 'const unsubscribePaint = source.subscribePaint((receipt) => onPainted?.(receipt))',
        replacement: `window.__munariPerf.sources.set(source.sourceId, {source,texture:()=>texture,uploadedRead:()=>uploadedPaint?.read??-1});
  window.__munariPerf.paintStats = paintStats;
  const unsubscribePaint = source.subscribePaint((receipt) => {
    window.__munariPerf.record('capture', {sourceId:source.sourceId,read:receipt.read,generation:receipt.frame.generation,width:receipt.storeSize[0],height:receipt.storeSize[1],changesDuringPaint:receipt.changesDuringPaint});
    onPainted?.(receipt);
  })`,
      },
    ],
  },
]
