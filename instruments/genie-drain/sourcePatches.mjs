// Genie-drain source patches — the markers the stationary pose probe replaces in the Genie scene.
// sourcePatches.test.ts checks each one against its file.
export const sourcePatches = [{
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
