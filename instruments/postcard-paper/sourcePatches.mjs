// Postcard-paper source patches — the markers the postcard probes replace in the served postcard scene.
// sourcePatches.test.ts checks each one against its file. Each runner applies only its own named
// subset; the exported `sourcePatches` joins them for the test. `flat` drops the paper's deformation.
const MESH = 'apps/lab/src/scenes/postcard/PostcardMesh.tsx'
const deform = '  deformSurfaceGeometry(mesh.geometry,[HERO_W,HERO_H],(x,y)=>paperPoint(x,y,shape))'
const frameState = '    const frameState = readSurfaceFrameState(surface)'
const edgePose = '    const st = f.current\n    const a = aim.current'
const lampPaper = '        pass.paper = createPaperLighting(renderer, pipeline, pass.mesh.material)'

export const postcardRendererPatches = [{
  probe: 'postcard-paper',
  file: 'apps/lab/src/scenes/postcard/PostcardStage.tsx',
  edits: [{
    marker: 'onCreated={(state) => state.gl.setClearAlpha(0)}',
    replacement: 'onCreated={(state) => { state.gl.setClearAlpha(0); window.__postcardState = state }}',
  }],
}]

export const paperRunPatches = [
  {
    probe: 'postcard-paper',
    file: 'apps/lab/src/scenes/light/lightShadowMaterial.ts',
    edits: [{
      marker: '  material.values.lightHeight.value = lightHeight',
      replacement: '  window.__paperLight = material\n  material.values.lightHeight.value = lightHeight',
    }],
  },
  {
    probe: 'postcard-paper',
    file: MESH,
    edits: [
      {
        marker: deform,
        replacement: `  window.__paperShape = shape
  window.__paperRipplePeak = Math.max(window.__paperRipplePeak ?? 0, shape.ripple)
  window.__paperContact = {quiet:modes.quiet,edgeA,edgeB}
${deform}`,
      },
      { marker: 'paperPoint(x,y,shape)', replacement: '({x,y,z:0})', when: context => context.flat },
    ],
  },
]

export const edgePatches = [
  {
    probe: 'postcard-edges',
    file: MESH,
    edits: [
      { marker: frameState, replacement: `    if(window.__freezeEdgePose)return;\n${frameState}` },
      {
        marker: edgePose,
        replacement: `    window.__setEdgePose=()=>{
      f.current.phase='afloat';f.current.t=1;f.current.still=1;
      group.position.set(sx,sy+HOVER_LIFT,0);group.rotation.set(-.22,-.06,-.035);
      deformSurfaceGeometry(mesh.geometry,[HERO_W,HERO_H],(x,y)=>paperPoint(x,y,{amount:1,bow:.6,curlA:2.85,curlB:.7,twist:0,ripple:0,time:0}));
      window.__freezeEdgePose=true;
    };\n${edgePose}`,
      },
    ],
  },
  {
    probe: 'postcard-edges',
    file: 'apps/lab/src/scenes/light/LightLamp.tsx',
    edits: [{ marker: lampPaper, replacement: `${lampPaper}\n        window.__edgeLight={renderer,draw:()=>state.draw()};` }],
  },
]

export const sourcePatches = [...postcardRendererPatches, ...paperRunPatches, ...edgePatches]
