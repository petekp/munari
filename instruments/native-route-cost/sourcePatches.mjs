// Native-route-cost source patches — a switch the page can turn on so that each
// Surface reads the page and then writes its host, the order used until
// 23 Dec 2026. sourcePatches.test.ts checks the marker.
const readAll = 'for (const surface of internal.surfaces.values()) readPlacement(surface, tallestZIndex)'

export const sourcePatches = [{
  probe: 'native-route-cost',
  file: 'packages/react/src/gpu/gpuNativeRoute.ts',
  edits: [{
    marker: readAll,
    replacement: `if ((globalThis as { __readThenWriteEach?: boolean }).__readThenWriteEach) {
        for (const surface of internal.surfaces.values()) {
          readPlacement(surface, new Map())
          stepSurface(surface, step)
        }
        return
      }
      ${readAll}`,
  }],
}]
