// surface-occlusion source patches — the switch the paired cost blocks use, and
// the deliberate faults. sourcePatches.test.ts checks each marker against its
// file.
//
// Every run serves `__occlusionForget`, which drops every mesh's kept hits.
// Called once per frame it restores the reuse the walk had before mesh hits
// were kept across frames: one raycast per mesh per frame along a still ray.
//
// FAULT=never-kept keeps no mesh's hits. The rest check must fail.
//
// FAULT=pointer-only keeps a mesh's hits while the pointer's ray is unchanged,
// whatever moved: the shortcut that skips the recheck until the pointer moves.
// The still-pointer check must fail.
//
// FAULT=stale-replay replays R3F's last pointer event after a bend, even when
// the pointer has moved since R3F heard it. The left-pointer check must fail.
export const faults = {
  'never-kept': { about: "a mesh's hits are never kept, so every question raycasts it again" },
  'pointer-only': { about: "a mesh's hits are kept while the ray is unchanged, even after the mesh or the Surface moved" },
  'stale-replay': { about: "a bend replays R3F's last pointer event after the pointer has left that place" },
}

export const sourcePatches = [
  {
    probe: 'surface-occlusion',
    file: 'packages/react/src/primitives/surface/surfaceOcclusion.ts',
    edits: [{
      marker: 'const meshHits = new WeakMap<THREE.Mesh, MeshHits>()\n',
      replacement: 'let meshHits = new WeakMap<THREE.Mesh, MeshHits>()\n' +
        ';(globalThis as { __occlusionForget?: () => void }).__occlusionForget = () => { meshHits = new WeakMap() }\n',
    }, {
      marker: '    inputs && kept && kept.reach >= far && kept.near === near && sameRay(kept.ray, ray) &&\n' +
        '    kept.inputs.length === inputs.length && kept.inputs.every((input, i) => input === inputs[i])\n',
      replacement: '    kept && sameRay(kept.ray, ray)\n',
      when: ({ fault }) => fault === 'pointer-only',
    }, {
      marker: '  if (after) meshHits.set(',
      replacement: '  if (after && false) meshHits.set(',
      when: ({ fault }) => fault === 'never-kept',
    }],
  },
  {
    probe: 'surface-occlusion',
    file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
    edits: [{
      marker: 'store.canvasHearsPointer() && pointerIsWhereR3fHeardIt(get().internal.lastEvent.current)) {',
      replacement: 'store.canvasHearsPointer()) {',
      when: ({ fault }) => fault === 'stale-replay',
    }],
  },
]
