// review-notes-occlusion source patches — the switch the paired cost blocks
// use, and the deliberate fault. sourcePatches.test.ts checks each marker
// against its file.
//
// Every run serves `__occlusionForget`, which drops every mesh's kept hits.
// Called once per frame it restores the reuse the walk had before mesh hits
// were kept across frames: one raycast per mesh per frame along a still ray.
// The paired blocks call it in their "every frame" arm, and FAULT=every-frame
// calls it on every frame of the run.
//
// FAULT=pointer-only keeps a mesh's hits while the pointer's ray is
// unchanged, whatever moved: the shortcut that skips the recheck until the
// pointer moves. The still-pointer check must fail on it.
export const faults = {
  'every-frame': { description: 'every mesh is raycast again on every frame, as before mesh hits were kept across frames' },
  'pointer-only': { description: "a mesh's hits are kept while the ray is unchanged, even after the mesh or the Surface moved" },
}

const occlusion = 'packages/react/src/primitives/surface/surfaceOcclusion.ts'

export const sourcePatches = [
  {
    probe: 'review-notes-occlusion',
    file: occlusion,
    edits: [{
      marker: 'const meshHits = new WeakMap<THREE.Mesh, MeshHits>()\n',
      replacement: 'let meshHits = new WeakMap<THREE.Mesh, MeshHits>()\n' +
        ';(globalThis as { __occlusionForget?: () => void }).__occlusionForget = () => { meshHits = new WeakMap() }\n',
    }, {
      marker: '    inputs && kept && kept.reach >= far && kept.near === near && sameRay(kept.ray, ray) &&\n' +
        '    kept.inputs.length === inputs.length && kept.inputs.every((input, i) => input === inputs[i])\n',
      replacement: '    kept && sameRay(kept.ray, ray)\n',
      when: ({ fault }) => fault === 'pointer-only',
    }],
  },
]
