// Performance probe patch helpers — shared names for the declarations in this folder.
const probe = 'performance'
const captureIdentity = 'captureId:perfCapture.id,sourceId:perfCapture.sourceId,read:perfCapture.read,'

const diagnosticsOn = context => context.captureDiagnostics
const stagesOn = context => context.captureStages
const routeTimingOn = context => context.routeTiming
const captureStorageOn = context => Boolean(context.captureStorage)
const never = () => false

function gated(when, edits) {
  return edits.map(edit => ({ ...edit, when }))
}

const fullCacheDrawObservation = {
  marker: 'context.drawImage(image, 0, 0, canvas.width, canvas.height)',
  replacement: "{ const started=performance.now(); context.drawImage(image, 0, 0, canvas.width, canvas.height); window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'fullCacheDrawSync',ms:performance.now()-started}) }",
}

export { probe, captureIdentity, diagnosticsOn, stagesOn, routeTimingOn, captureStorageOn, never, gated, fullCacheDrawObservation }
