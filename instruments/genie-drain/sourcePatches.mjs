// Genie-drain source patches — the markers the stationary pose probe and the
// shadow check replace in the Genie scene. Each applies only its own list.
// sourcePatches.test.ts checks each one against its file.
export const posePatches = [{
  probe: 'genie-drain-pose-flash',
  file: 'apps/lab/src/scenes/genie/Genie.tsx',
  prefixFor: context => `import {surfaceStoreOf as __poseStoreOf} from ${JSON.stringify(context.surfaceHandleModule)};\n`,
  edits: [
    {
      marker: '  const api: GestureApi = {',
      replacement: '  window.__poseStore=(win:WinId)=>__poseStoreOf(storeOf(win).handle);\n  const api: GestureApi = {',
    },
    {
      marker: '  useCanvasFrame(({ clock }, dt) => {',
      replacement: '  useCanvasFrame(({ clock, scene, camera, gl }, dt) => {',
    },
    {
      marker: 'deformSheets([geo, filmGeoRef.current], f, params, visibleT, wobble)',
      replacement: 'deformSheets([geo, filmGeoRef.current], f, params, window.__fixedPose?.win===win ? 0 : visibleT, wobble); if (window.__fixedPose?.win===win) window.__poseFlightS=f.duration; window.__fixedPose?.observe({scene,camera,gl,win})',
    },
  ],
}, {
  probe: 'genie-drain-pose-flash',
  file: 'apps/lab/src/scenes/genie/genieSheets.ts',
  edits: [
    {
      // The texture controls replace what the sheet samples, which on a node material is its capture node's value.
      marker: 'createGenieMaterial(nodes, shade)',
      replacement: 'Object.assign(createGenieMaterial(nodes, shade), {userData: {captureNode: nodes.map}})',
    },
  ],
}]

export const slowFlightPatches = [{
  probe: 'genie-shadow-travels',
  file: 'apps/lab/src/scenes/genie/genieTuning.ts',
  edits: [
    {
      // scheda's Shift-click flight then lasts 0.62 s x 1.8 x 600 = 670 s. The
      // check's run ends at its 60 s hard deadline (hardDeadline.mjs), when
      // pourIn has spent under 3% of the journey, so the sheet stays square for
      // every frame judged at any drawing speed.
      marker: 'export const SLOW = 6',
      replacement: 'export const SLOW = 600',
    },
  ],
}]

export const sourcePatches = [...posePatches, ...slowFlightPatches]
