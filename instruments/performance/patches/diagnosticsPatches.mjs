// Performance probe — capture diagnostics patches (see ../sourcePatches.mjs).
import { probe, diagnosticsOn, gated } from './patchHelpers.mjs'

// ── capture diagnostics ─────────────────────────────────────────────
// Source/read timing and reuse decisions. Controls exceeded a 50 ms frame-p95
// diagnostic threshold at 6× on 2026-10-14 (docs/performance-diagnosis.md).
// The observer owns collection.

export const diagnosticsPatches = [
  {
    probe,
    file: 'packages/react/src/primitives/surface/surfaceSourceRuntime.ts',
    edits: gated(diagnosticsOn, [
      {
        marker: '    anyUpload = true',
        replacement: `    anyUpload = true
    window.__munariPerf.record('uploadArmed', {sourceId:source.sourceId,read:pendingUploadRead,generation:pendingUploadGeneration,version:texture.version,width:source.canvas.width,height:source.canvas.height})`,
      },
    ]),
  },
  {
    probe,
    file: 'packages/react/src/primitives/surface/surfaceSourcePad.ts',
    edits: gated(diagnosticsOn, [
      {
        marker: '      const next = read()',
        replacement: `      const perfChromeStarted=performance.now()
      const next = read()
      window.__munariPerf.record('captureStage',{stage:'measureChromeSync',sourceId:source.sourceId,read:source.currentPaint()?.read??null,ms:performance.now()-perfChromeStarted})`,
      },
    ]),
  },
  {
    probe,
    file: 'packages/react/src/snapdomInputSvg.ts',
    edits: gated(diagnosticsOn, [
      {
        marker: `      return candidate === field && printableAscii(next) && Array.from(next).every((character) => characters.has(character) || additionalCharacters.has(character))
        && nextScroll[0] === scroll[0] && nextScroll[1] === scroll[1]
        && candidate.selectionStart !== null && candidate.selectionStart === candidate.selectionEnd`,
        replacement: `      const reject=(reason:string)=>{window.__munariPerf.record('svgReuseRejected',{...window.__munariPerf.identityFor(field),reason});return false}
      if (candidate !== field) return reject('different-field')
      if (!printableAscii(next)) return reject('non-ascii')
      if (!Array.from(next).every((character) => characters.has(character) || additionalCharacters.has(character))) return reject('font-range')
      if (nextScroll[0] !== scroll[0] || nextScroll[1] !== scroll[1]) return reject('scroll-position')
      if (candidate.selectionStart === null || candidate.selectionStart !== candidate.selectionEnd) return reject('selection')
      return true`,
      },
    ]),
  },
  {
    probe,
    file: 'packages/react/src/snapdomInputRegions.ts',
    edits: gated(diagnosticsOn, [
      {
        marker: '  const observedAncestors = new WeakSet<Element>()',
        replacement: `  const observedAncestors = new WeakSet<Element>()
  let perfIdentity: {sourceId:number|null;read:number|null} = {sourceId:null,read:null}
  let perfClipReason = 'not-evaluated'
  let perfTemplateReason = 'not-evaluated'
  let perfTextReason = 'not-evaluated'
  const perfStage = (stage:string,started:number) => window.__munariPerf.record('captureStage',{...perfIdentity,stage,ms:performance.now()-started})
  const perfReject = <T,>(ok:T,reason:string,reject:(reason:string)=>void) => {if(!ok)reject(reason);return ok}`,
      },
      {
        marker: '  const invalidated = () => {',
        replacement: `  const invalidated = (reason?:Event|string) => {
    window.__munariPerf.record('regionInvalidated',{...window.__munariPerf.identityFor(root),reason:typeof reason==='string'?reason:reason?.type??'unspecified',epoch:epoch+1})`,
      },
      {
        marker: '  const invalidate = () => { refreshPending = true; invalidated() }',
        replacement: "  const invalidate = () => { refreshPending = true; invalidated('refresh') }",
      },
      {
        marker: '      currentField = field\n      invalidated()',
        replacement: `      currentField = field
      invalidated('focused-field-changed')`,
      },
      {
        marker: '    if (changed) invalidated()',
        replacement: `    if (changed) {
      window.__munariPerf.record('regionMutation',{...window.__munariPerf.identityFor(root),attributes:[...new Set(records.flatMap(record=>record.attributeName?[record.attributeName]:[]))],childList:records.some(record=>record.type==='childList'),characterData:records.some(record=>record.type==='characterData')})
      invalidated('dom-mutation')
    }`,
      },
      {
        marker: '    invalidated()\n  }, listeners.signal)',
        replacement: '    invalidated(event)\n  }, listeners.signal)',
      },
      {
        marker: 'root.contains(event.target)) invalidated()',
        replacement: 'root.contains(event.target)) invalidated(event)',
      },
      {
        marker: '  const styles = (element: Element, style: CSSStyleDeclaration) => {',
        replacement: `  const styles = (element: Element, style: CSSStyleDeclaration) => {
    const perfStylesStarted=performance.now()
    try {`,
      },
      {
        marker: '    return serialized\n  }\n  const controlState',
        replacement: `    return serialized
    }finally{perfStage('snapshotStylePropertiesSync',perfStylesStarted)}
  }
  const controlState`,
      },
      {
        marker: "  const controlState = (field: HTMLInputElement | null) => Array.from(root.querySelectorAll('input,textarea,select'), (control) => {",
        replacement: `  const controlState = (field: HTMLInputElement | null) => {
    const started=performance.now()
    try {return Array.from(root.querySelectorAll('input,textarea,select'), (control) => {`,
      },
      {
        marker: '    return null\n  })\n  const ancestorPaint',
        replacement: `    return null
    })}finally{perfStage('snapshotControlStateSync',started)}
  }
  const ancestorPaint`,
      },
      {
        marker: '  const ancestorPaint = (field: HTMLInputElement | null) => {',
        replacement: '  const ancestorPaint = (field: HTMLInputElement | null) => {\n    const perfAncestorStarted=performance.now()',
      },
      {
        marker: '    return { ancestors, untransformed, boundedPaint }',
        replacement: `    perfStage('snapshotAncestorPaintSync',perfAncestorStarted)
    return { ancestors, untransformed, boundedPaint }`,
      },
      {
        marker: '    const box = root.getBoundingClientRect()\n    const rect = field?.getBoundingClientRect()',
        replacement: `    const perfGeometryStarted=performance.now()
    const box = root.getBoundingClientRect()
    const rect = field?.getBoundingClientRect()
    perfStage('snapshotGeometrySync',perfGeometryStarted)`,
      },
      {
        marker: '    const key = JSON.stringify([sx, sy',
        replacement: '    const perfKeyStarted=performance.now()\n    const key = JSON.stringify([sx, sy',
      },
      {
        marker: '    const clip = rect ? regionClip(rect, cpuStorage) : undefined',
        replacement: `    perfStage('snapshotKeyBuildSync',perfKeyStarted)
    const perfEligibilityStarted=performance.now()
    const clip = rect ? regionClip(rect, cpuStorage) : undefined`,
      },
      {
        marker: `    const eligible = cpuEligible && boundedPaint && field !== null && rect !== undefined && paint.untransformed && placeholderSupported
      && supportsGeometry(box, sx, sy) && document.fonts.status === 'loaded'
      && !root.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running')`,
        replacement: `    let perfEligibilityReason='eligible'
    const reject=(reason:string)=>{perfEligibilityReason=reason}
    const eligible = perfReject(cpuEligible,'cpu-field',reject)
      && perfReject(boundedPaint,'unbounded-paint-or-pseudo',reject)
      && perfReject(field !== null,'no-focused-text-input',reject)
      && perfReject(rect !== undefined,'no-field-rect',reject)
      && perfReject(paint.untransformed,'transformed',reject)
      && perfReject(placeholderSupported,'placeholder',reject)
      && perfReject(supportsGeometry(box, sx, sy),'geometry',reject)
      && perfReject(document.fonts.status === 'loaded','fonts-loading',reject)
      && perfReject(!root.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'),'running-animation',reject)
    perfStage('snapshotEligibilitySync',perfEligibilityStarted)
    window.__munariPerf.record('regionEligibility',{...perfIdentity,eligible:Boolean(eligible),reason:perfEligibilityReason})`,
      },
      {
        marker: `  const inputClip = (state: ReturnType<typeof snapshot>, field: HTMLInputElement | null, value: string | null) =>
    regionSupported && state.eligible && field !== null && cachedEpoch === epoch && cachedKey === state.key
      && cachedValue !== value && pendingInput?.field === field && pendingInput.value === value
      ? state.clip : undefined`,
        replacement: `  const inputClip = (state: ReturnType<typeof snapshot>, field: HTMLInputElement | null, value: string | null) => {
    perfClipReason='region'
    const reject=(reason:string)=>{perfClipReason=reason}
    return perfReject(regionSupported,'unsupported-region',reject)
      && perfReject(state.eligible,'snapshot-ineligible',reject)
      && perfReject(field !== null,'no-focused-text-input',reject)
      && perfReject(cachedEpoch === epoch,'cache-invalidated',reject)
      && perfReject(cachedKey === state.key,'snapshot-key-changed',reject)
      && perfReject(cachedValue !== value,'value-unchanged',reject)
      && perfReject(pendingInput?.field === field,'no-pending-input-for-field',reject)
      && perfReject(pendingInput.value === value,'pending-value-changed',reject)
      ? state.clip : undefined
  }`,
      },
      {
        marker: '  ) => clip && field && value !== null && inputSvg?.canReuse(field, value, scroll) ? inputSvg : null',
        replacement: `  ) => {
    perfTemplateReason='reused-svg'
    const reject=(reason:string)=>{perfTemplateReason=reason}
    return perfReject(clip,'no-region',reject)
      && perfReject(field,'no-field',reject)
      && perfReject(value !== null,'no-value',reject)
      && perfReject(inputSvg,'no-template',reject)
      && perfReject(inputSvg!.canReuse(field!, value!, scroll),'svg-eligibility',reject) ? inputSvg : null
  }`,
      },
      {
        marker: '    if (!template || !field || value === null || textPreparation?.template !== template || !textPainter?.canReuse(field, value, scroll)) return false',
        replacement: `    perfTextReason='direct-text'
    if (!template) {perfTextReason='no-reusable-svg';return false}
    if (!field) {perfTextReason='no-field';return false}
    if (value === null) {perfTextReason='no-value';return false}
    if (textPreparation?.template !== template) {perfTextReason='not-prepared-for-template';return false}
    if (!textPainter) {perfTextReason='preparation-pending-or-ineligible';return false}
    if (!textPainter.canReuse(field, value, scroll)) {perfTextReason='text-eligibility';return false}`,
      },
      {
        marker: '    if (!textPainter.paint(value)) {\n      cachedEpoch = previousEpoch',
        replacement: `    if (!textPainter.paint(value)) {
      perfTextReason='text-paint-rejected'
      cachedEpoch = previousEpoch`,
      },
      {
        marker: "      if (disposed) throw new Error('munari: input region rasterizer is disposed')",
        replacement: `      if (disposed) throw new Error('munari: input region rasterizer is disposed')
      perfIdentity=window.__munariPerf.identityFor(root)
      perfClipReason=perfTemplateReason=perfTextReason='not-evaluated'`,
      },
      {
        marker: '      if (!regionSupported) {\n        const invalidate = refreshPending',
        replacement: `      if (!regionSupported) {
        window.__munariPerf.record('regionPath',{...perfIdentity,path:'full',clipReason:'unsupported-region'})
        const invalidate = refreshPending`,
      },
      {
        marker: '      if (!invalidate && unchangedInput(state, value, scroll)) {',
        replacement: `      if (!invalidate && unchangedInput(state, value, scroll)) {
        window.__munariPerf.record('regionPath',{...perfIdentity,path:'unchanged',clipReason:perfClipReason})`,
      },
      {
        marker: '      if (paintText(template, field, value, scroll)) return canvas',
        replacement: `      if (paintText(template, field, value, scroll)) {
        window.__munariPerf.record('regionPath',{...perfIdentity,path:'direct-text',clipReason:perfClipReason,templateReason:perfTemplateReason,textReason:perfTextReason})
        return canvas
      }
      window.__munariPerf.record('regionPath',{...perfIdentity,path:template?'reused-svg':clip?'region':'full',clipReason:perfClipReason,templateReason:perfTemplateReason,textReason:perfTextReason,invalidate,cachedEpoch,epoch})`,
      },
      {
        marker: '      regionSupported = false',
        replacement: `      window.__munariPerf.record('regionFallback',{...perfIdentity,reason:'unsupported-svg-region'})
      regionSupported = false`,
      },
    ]),
  },
  {
    probe,
    file: 'packages/core/src/paint/rasterizedSource.ts',
    edits: gated(diagnosticsOn, [
      {
        marker: '  let lastStartedAt = -Infinity',
        replacement: `  let lastStartedAt = -Infinity
  let perfFirstRequestAt: number | null = null
  let perfLatestRequestAt: number | null = null
  let perfRequestCount = 0
  let perfRequestsWhileCapturing = 0
  const perfRequestCauses = new Set<string>()`,
      },
      {
        marker: '    let waiting = true',
        replacement: `    window.__munariPerf.record('captureAdmissionWait',{sourceId:body.sourceId,read:body.nextRead(),requestedMs:quietOwed,periodOwed,immediate,lastFinishedAt,lastStartedAt})
    let waiting = true`,
      },
      {
        marker: '    const read = body.beginRead()',
        replacement: `    const read = body.beginRead()
    window.__munariPerf.record('captureReadStarted',{sourceId:body.sourceId,read,firstRequestAt:perfFirstRequestAt,latestRequestAt:perfLatestRequestAt,requestCount:perfRequestCount,requestsWhileCapturing:perfRequestsWhileCapturing,requestCauses:[...perfRequestCauses]})
    perfFirstRequestAt = perfLatestRequestAt = null
    perfRequestCount = perfRequestsWhileCapturing = 0
    perfRequestCauses.clear()`,
      },
      {
        marker: '      const image = await rasterize(body.frame, scaleX, scaleY, { selection })',
        replacement: `      const perfRasterStarted=performance.now()
      const image = await rasterize(body.frame, scaleX, scaleY, { selection })
      window.__munariPerf.record('captureStage',{stage:'rasterizeWall',sourceId:body.sourceId,read,ms:performance.now()-perfRasterStarted})`,
      },
      {
        marker: '      lastFinishedAt = clock.now()',
        replacement: `      lastFinishedAt = clock.now()
      window.__munariPerf.record('captureReadFinished',{sourceId:body.sourceId,read,changesDuringPaint})`,
      },
      {
        marker: '  function request() {\n    if (disposed) return',
        replacement: `  function request(perfCause?: Event | string) {
    if (disposed) return
    const perfRequestedAt=performance.now()
    perfFirstRequestAt ??= perfRequestedAt
    perfLatestRequestAt = perfRequestedAt
    perfRequestCount++
    if (capturing) perfRequestsWhileCapturing++
    perfRequestCauses.add(typeof perfCause === 'string' ? perfCause : perfCause?.type ?? 'unspecified')`,
      },
      {
        marker: '    if (followsChanges()) request()',
        replacement: "    if (followsChanges()) request('mutation')",
      },
      {
        marker: '      if (!sameChain(hoverChain(), rasteredHover)) request()',
        replacement: "      if (!sameChain(hoverChain(), rasteredHover)) request('hover')",
      },
      {
        marker: '  request()\n\n  return {',
        replacement: `  request('initial')

  return {`,
      },
      {
        marker: '      if (options?.immediate) immediate = true\n      request()',
        replacement: `      if (options?.immediate) immediate = true
      request('explicit')`,
      },
      {
        marker: `    if (reason === 'box' || reason === 'density') {
      request()`,
        replacement: `    if (reason === 'box' || reason === 'density') {
      request(reason)`,
      },
      {
        marker: 'if (rasteredStore[0] !== canvas.width || rasteredStore[1] !== canvas.height) request()',
        replacement: "if (rasteredStore[0] !== canvas.width || rasteredStore[1] !== canvas.height) request('rest')",
      },
    ]),
  },
]
