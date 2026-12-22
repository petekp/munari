// Input-region source patches — the markers the probe's Vite plugin replaces in the core texture source and the snapdom input-region modules.
// sourcePatches.test.ts checks each one against its file. Edits with a when() apply only when the probe's fault flag for them is set.

export const sourcePatches = [
  {
    probe: 'input-regions',
    file: 'packages/core/src/paint/rasterCarry.ts',
    edits: [
      {
        marker: 'const kctx = captureContext(keep)',
        replacement: "const kctx = keep.getContext('2d')",
        when: context => context.gpuCarry === true,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/core/src/paint/storeCaret.ts',
    edits: [
      {
        marker: '    if (kept && ctx) {',
        replacement: '    if (!kept && ctx) {',
        when: context => context.keepCaret === true,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/core/src/paint/sourceSelection.ts',
    edits: [
      {
        marker: '    if (same) return',
        replacement: '    if (same || next === null) return',
        when: context => context.keepSelection === true,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/core/src/paint/captureMemory.ts',
    edits: [
      {
        marker: "captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'",
        replacementFor: context => `captureMemory = ${JSON.stringify(context.storage)}`,
        when: context => Boolean(context.storage),
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'apps/lab/src/scenes/controls/Controls.tsx',
    edits: [{ marker: 'export function ControlsApp() {', replacement: 'function OriginalControlsApp() {' }],
  },
  {
    probe: 'input-regions',
    file: 'packages/react/src/snapdomInputRegions.ts',
    edits: [
      {
        marker: '  const styles = (element: Element, style: CSSStyleDeclaration) => {',
        replacement: `  const proveStyle = (style: CSSStyleDeclaration, serialized: string) => {
    if(window.regionProofCheckStyles){
      const expected=Array.from(style,property=>property+':'+style.getPropertyValue(property)).join(';')
      window.regionProofStyleIntegrityChecks=(window.regionProofStyleIntegrityChecks??0)+1
      if(serialized!==expected)(window.regionProofStyleMismatches??=[]).push({serialized,expected})
    }
    return serialized
  }
  const styles = (element: Element, style: CSSStyleDeclaration) => {`,
      },
      {
        marker: '      if (unchanged === count) return previous.serialized',
        replacement: `      if (unchanged === count) {
        window.regionProofStyleCacheHits=(window.regionProofStyleCacheHits??0)+1
        return proveStyle(style,previous.serialized)
      }`,
      },
      {
        marker: "    return serialized\n  }\n  const controlState",
        replacement: `    window.regionProofStyleSerializations=(window.regionProofStyleSerializations??0)+1
    return proveStyle(style,serialized)
  }
  const controlState`,
      },
      {
        marker: '    let unchanged = 0',
        replacement: `    if(window.regionProofFreezeStyles&&previous&&previous.names.length===count){
      window.regionProofFrozenStyles=(window.regionProofFrozenStyles??0)+1
      return previous.serialized
    }
    let unchanged = 0`,
        when: context => context.freezeStyles === true,
      },
      {
        marker: ' && cachedInputVersion === inputVersion',
        replacement: '',
        when: context => context.ignoreInputVersion === true,
      },
      {
        marker: '    cpuStorage ??= context.getContextAttributes().willReadFrequently === true\n    cachedEpoch = -1',
        replacement: '    cpuStorage ??= context.getContextAttributes().willReadFrequently === true',
        when: context => context.reuseFailedCache === true,
      },
      {
        marker: 'const bufferWidth = Math.min(state.width, Math.max(1, x + image.width))',
        replacement: 'const bufferWidth = image.width',
        when: context => context.localOrigin === true,
      },
      {
        marker: 'const bufferHeight = Math.min(state.height, Math.max(1, y + image.height))',
        replacement: 'const bufferHeight = image.height',
        when: context => context.localOrigin === true,
      },
      {
        marker: 'regionContext.clearRect(x, y, image.width, image.height)',
        replacement: 'regionContext.clearRect(0, 0, image.width, image.height)',
        when: context => context.localOrigin === true,
      },
      {
        marker: 'regionContext.drawImage(image, x, y, image.width, image.height)',
        replacement: 'regionContext.drawImage(image, 0, 0, image.width, image.height)',
        when: context => context.localOrigin === true,
      },
      {
        marker: 'context.drawImage(regionCanvas, left, top, width, height, left, top, width, height)',
        replacement: 'context.drawImage(regionCanvas, left - x, top - y, width, height, left, top, width, height)',
        when: context => context.localOrigin === true,
      },
      {
        marker: "    if (!context) throw new Error('munari: input region cache has no 2D context')",
        replacement: "    window.regionProofCacheMemory=context?.getContextAttributes().willReadFrequently;\n    if (!context) throw new Error('munari: input region cache has no 2D context')",
      },
      {
        marker: '      if (!fullBackground.paint(image, context)) context.drawImage(image, 0, 0, canvas.width, canvas.height)',
        replacement: `      if(window.regionProofDrawFail){window.regionProofDrawFail=false;throw new Error('deliberate region cache draw failure')}
      if (!fullBackground.paint(image, context)) context.drawImage(image, 0, 0, canvas.width, canvas.height)`,
      },
      {
        marker: 'const x = Math.round((clip.x - state.box.x - state.scrollX) * sx)',
        replacement: 'const x = Math.round((clip.x - state.box.x - state.scrollX) * sx) + 1',
        when: context => context.shiftPatch === true,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/react/src/snapdomFullBackground.ts',
    edits: [
      {
        marker: '  let frame: BackgroundFrame | null = null',
        replacement: '  const proofReusedBackgrounds = new WeakSet<HTMLImageElement>()\n  let frame: BackgroundFrame | null = null',
      },
      {
        marker: '    async decodeFull(url: string, width: number, height: number): Promise<HTMLImageElement> {',
        replacement: `    async decodeFull(url: string, width: number, height: number): Promise<HTMLImageElement> {
      window.regionProofBackgroundCalls=(window.regionProofBackgroundCalls??0)+1
      try {`,
      },
      {
        marker: '    },\n    paint(image: HTMLImageElement, context: CanvasRenderingContext2D): boolean {',
        replacement: `      } finally { window.regionProofBackgroundFinished=(window.regionProofBackgroundFinished??0)+1 }
    },
    paint(image: HTMLImageElement, context: CanvasRenderingContext2D): boolean {`,
      },
      {
        marker: '      if (!context?.getContextAttributes().willReadFrequently) return decodeImage(url, width, height)',
        replacement: `      if (!context?.getContextAttributes().willReadFrequently) {
        window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
        return decodeImage(url, width, height)
      }`,
      },
      {
        marker: '      if (!backgroundSizeSupported(width, height)) return decodeImage(url, width, height)',
        replacement: `      if (!backgroundSizeSupported(width, height)) {
        window.regionProofBackgroundBudgetFallbacks=(window.regionProofBackgroundBudgetFallbacks??0)+1
        window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
        return decodeImage(url, width, height)
      }`,
      },
      {
        marker: '        if (width * split.cssHeight !== height * split.cssWidth) return decodeImage(url, width, height)',
        replacement: `        if (width * split.cssHeight !== height * split.cssWidth) {
          window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
          return decodeImage(url, width, height)
        }`,
      },
      {
        marker: '        if (!split) return decodeImage(url, width, height)',
        replacement: `        if (!split) {
          window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
          return decodeImage(url, width, height)
        }`,
      },
      {
        marker: '          images.set(image, frame)',
        replacement: '          proofReusedBackgrounds.add(image)\n          images.set(image, frame)',
      },
      {
        marker: '        pending = backgroundCanvas',
        replacement: `        pending = backgroundCanvas
        window.regionProofBackgroundPreparations=(window.regionProofBackgroundPreparations??0)+1
        window.regionProofBackgroundPending={canvas:backgroundCanvas,signal}`,
      },
      {
        marker: '        const backgroundImage = await decodeImage(svgUrl(split.background), width, height)',
        replacement: `        if(window.regionProofBackgroundDecodeFail){window.regionProofBackgroundDecodeFail=false;throw new Error('deliberate background decode failure')}
        if(window.regionProofBackgroundHold){window.regionProofBackgroundHold=false;await new Promise(resolve=>{window.regionProofBackgroundRelease=resolve})}
        const backgroundImage = await decodeImage(svgUrl(split.background), width, height)`,
      },
      {
        marker: '      } catch {\n        if (pending)',
        replacement: `      } catch {
        window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
        if (pending)`,
      },
      {
        marker: '      context.drawImage(background.canvas, 0, 0, image.width, image.height)',
        replacement: `      context.drawImage(background.canvas, 0, 0, image.width, image.height)
      if(window.regionProofBackgroundDrawFail){window.regionProofBackgroundDrawFail=false;throw new Error('deliberate background draw failure')}`,
      },
      {
        marker: '      images.delete(image)\n      return true',
        replacement: `      images.delete(image)
      if(proofReusedBackgrounds.has(image))window.regionProofBackgroundHits=(window.regionProofBackgroundHits??0)+1
      else window.regionProofBackgroundPreparedPaints=(window.regionProofBackgroundPreparedPaints??0)+1
      return true`,
      },
      {
        marker: '        const key = `${width}x${height}:${split.key}`',
        replacement: `        let key = \`\${width}x\${height}:\${split.key}\`
        if(window.regionProofFreezeBackground&&frame){key=frame.key;window.regionProofFrozenBackgrounds=(window.regionProofFrozenBackgrounds??0)+1}`,
        when: context => context.freezeBackground === true,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/react/src/snapdomInputText.ts',
    edits: [
      {
        marker: '    configureText(context, paint)\n    context.beginPath()',
        replacement: "    configureText(context, paint)\n    if(window.regionProofAutoKerningActive)context.fontKerning='auto'\n    context.beginPath()",
        when: context => context.autoKerning === true,
      },
      {
        marker: '    !disposed && !options.signal.aborted && field === options.field',
        replacement: '    !window.regionProofForceSvg && !disposed && !options.signal.aborted && field === options.field',
      },
      {
        marker: '  !options.signal.aborted && options.root.contains(options.field)',
        replacement: '  !window.regionProofForceSvg && !options.signal.aborted && options.root.contains(options.field)',
      },
      {
        marker: '  attachTextCanvas(certificate, paint)',
        replacement: `  attachTextCanvas(certificate, paint)
  window.regionProofTextPreparations=(window.regionProofTextPreparations??0)+1`,
      },
      {
        marker: '    const image = await template.blank()',
        replacement: `    const imagePromise=template.blank()
    if(window.regionProofTextHold){window.regionProofTextHold=false;window.regionProofTextPending={certificate,blank,signal};await new Promise(resolve=>{window.regionProofTextRelease=resolve})}
    const image = await imagePromise`,
      },
      {
        marker: '        context.drawImage(blank, pixels.left, pixels.top)',
        replacement: `        window.regionProofTextAttempts=(window.regionProofTextAttempts??0)+1
        context.drawImage(blank, pixels.left, pixels.top)
        if(window.regionProofTextDrawFail){window.regionProofTextDrawFail=false;throw new Error('deliberate text draw failure')}`,
      },
      {
        marker: '      return true\n    },\n    dispose()',
        replacement: `      window.regionProofTextHits=(window.regionProofTextHits??0)+1
      return true
    },
    dispose()`,
      },
      {
        marker: "    signal.removeEventListener('abort', releasePending)",
        replacement: `    signal.removeEventListener('abort', releasePending)
    window.regionProofTextFinished=(window.regionProofTextFinished??0)+1`,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/react/src/snapdomInputSvg.ts',
    edits: [
      { marker: '    render(next: string) {', replacement: '    async render(next: string) {' },
      {
        marker: '      return decodeInputSvg(document, width, height)',
        replacement: `      window.regionProofSvgAttempts=(window.regionProofSvgAttempts??0)+1
      if(window.regionProofSvgFail){window.regionProofSvgFail=false;throw new Error('deliberate region decode failure')}
      if(window.regionProofSvgHold){window.regionProofSvgHold=false;await new Promise(resolve=>{window.regionProofRelease=resolve})}
      const image=await decodeInputSvg(document, width, height)
      window.regionProofSvgHits=(window.regionProofSvgHits??0)+1
      return image`,
      },
    ],
  },
  {
    probe: 'input-regions',
    file: 'packages/react/src/snapdom.ts',
    edits: [
      {
        marker: 'layout ? normalizeRegionLayout(url, layout, capture.meta) : null',
        replacement: 'null',
        when: context => context.legacyViewport === true,
      },
      {
        marker: "const root = new DOMParser().parseFromString(decodeURIComponent(url.slice(comma + 1)), 'image/svg+xml').documentElement",
        replacement: "const root = new DOMParser().parseFromString(decodeURIComponent(url.slice(comma + 1)), 'image/svg+xml').documentElement; if(window.regionProofUnknownViewport)root.querySelector('foreignObject')?.remove()",
      },
      {
        marker: '  const capture = await snapdom(element, {',
        replacement: `  if(!window.regionProofReference)window.regionProofCalls?.push({clip:options.clip??null,invalidate:options.invalidate??false});
  if(window.regionProofHoldBeforeCapture && options.clip){window.regionProofHoldBeforeCapture=false;await new Promise(resolve=>{window.regionProofReleaseBeforeCapture=resolve})}
  const capture = await snapdom(element, {`,
      },
      {
        marker: '  if (decodeFull) {',
        replacement: `  if(!options.clip&&options.decodeFull&&!decodeFull){
    window.regionProofBackgroundViewportFallbacks=(window.regionProofBackgroundViewportFallbacks??0)+1
    window.regionProofBackgroundFallbacks=(window.regionProofBackgroundFallbacks??0)+1
  }
  if (decodeFull) {`,
      },
      {
        marker: '  await image.decode()',
        replacement: `  if(window.regionProofFail && options.clip){window.regionProofFail=false;throw new Error('deliberate region decode failure')}
  if(window.regionProofHold && options.clip){window.regionProofHold=false;await new Promise(resolve=>{window.regionProofRelease=resolve})}
  await image.decode()`,
      },
    ],
  },
]
