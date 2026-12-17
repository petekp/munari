// Light-opening source patches — the markers the readiness profile replaces in the served Light page.
// sourcePatches.test.ts checks each one against its file. The profile helper
// is put before each patched file, so the marks and timers exist in its module scope.
// A draw is skipped while its pipelines build, so a first draw is timed on the
// first call whose `wait.draw` reports that nothing was skipped.
const helper = `
function profileMark(name,extra={}){(window.__lightProfile??=[]).push({name,time:performance.timeOrigin+performance.now(),...extra})}
const profileSeen=new Set();
function profileWork(name,run){const start=performance.now();try{return run()}finally{profileMark(name,{duration:performance.now()-start})}}
function profileCall(name,run){if(profileSeen.has(name))return run();profileSeen.add(name);return profileWork(name,run)}
function profileDrawn(name,run){if(profileSeen.has(name))return run();const start=performance.now();const drew=run();if(drew){profileSeen.add(name);profileMark(name,{duration:performance.now()-start})}return drew}
async function profileAwait(name,run){const start=performance.now();try{return await run()}finally{profileMark(name,{duration:performance.now()-start})}}
`

const profileCalls = [
  ['shadow-renderer', 'new WebGPURenderer({ canvas, antialias: true, alpha: false, depth: true })'],
  ['headline-setup', 'createHeadlineTreatments(title.current,pass.mesh.material,redraw,page,headlineLost)'],
]
const drawnCalls = [
  ['shadow-first-draw', 'display.draw(wait, pass.scene, pass.camera, pass.paper, flyer.read())'],
  ['bulb-first-draw', 'bulbWait.draw(() => bulbPipeline.render(state.bulb.scene, state.bulb.camera))'],
]

// Constructing a WebGPURenderer acquires no device; init() does, asynchronously.
const initWait = ([label, next, timed = next, chain = 'void init.then(']) => ({
  marker: `    const init = renderer.init()\n    ${chain}\n      () => {\n        if (cancelled) return\n        ${next}`,
  replacement: `    const profileInitStart = performance.now()\n    const init = renderer.init()\n    ${chain}\n      () => {\n        profileMark('${label}',{duration:performance.now()-profileInitStart})\n        if (cancelled) return\n        ${timed}`,
})

const inkCall = 'buildInkMask(inner, lines, previous?.mask)'

export const sourcePatches = [
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/LightLamp.tsx',
    prefix: helper,
    edits: [
      ...profileCalls.map(([label, expression]) => ({
        marker: expression,
        replacement: `profileCall('${label}',()=>${expression})`,
      })),
      ...drawnCalls.map(([label, expression]) => ({
        marker: expression,
        replacement: `profileDrawn('${label}',()=>${expression})`,
      })),
      initWait(['shadow-init', 'setDegraded(false)\n        pass.paper = createPaperLighting(']),
      { marker: inkCall, replacement: `profileWork('headline-mask',()=>${inkCall})` },
      {
        marker: '      worker.onmessage = (event: MessageEvent<ReliefReply>) => {',
        replacement: "      worker.onmessage = (event: MessageEvent<ReliefReply>) => {\nprofileMark('worker-received',{worker:event.data.__profile});",
      },
      {
        marker: '        worker.postMessage(request)',
        replacement: "        profileMark('worker-request',{size:[plan.width,plan.height],boxes:plan.boxes.length});worker.postMessage(request)",
      },
      { marker: "        reportReady('enhanced')", replacement: "        profileMark('composition-ready');reportReady('enhanced')" },
    ],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/lightBulbCanvas.ts',
    prefix: helper,
    edits: [
      {
        marker: 'new WebGPURenderer({ canvas, antialias: true, alpha: true, depth: true })',
        replacement: "profileCall('bulb-renderer',()=>new WebGPURenderer({ canvas, antialias: true, alpha: true, depth: true }))",
      },
      initWait(['bulb-init', 'return bakeRoomEnvironment(renderer)', "return profileAwait('environment',()=>bakeRoomEnvironment(renderer))", 'const startup = init.then(']),
    ],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/lightHeadlineTreatments.ts',
    prefix: helper,
    edits: [
      { marker: 'pipeline.render(scene,camera)', replacement: "profileCall('headline-first-draw',()=>pipeline.render(scene,camera))" },
      {
        marker: '  const init=renderer.init()\n  void init.then(()=>{if(alive){',
        replacement: "  const profileInitStart=performance.now()\n  const init=renderer.init()\n  void init.then(()=>{profileMark('headline-init',{duration:performance.now()-profileInitStart});if(alive){",
      },
    ],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/lightReliefWorker.ts',
    edits: [
      { marker: '  const mask = paintRelief(plan, offscreenPainter)', replacement: '  const start=performance.now();const mask = paintRelief(plan, offscreenPainter)' },
      {
        marker: '  const reply: ReliefReply = { id, mask }',
        replacement: '  const reply: ReliefReply = { id, mask, __profile:{start:performance.timeOrigin+start,duration:performance.now()-start} }',
      },
    ],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/lightOpening.ts',
    prefix: helper,
    edits: [{
      marker: "    void document.fonts.ready.then(() => { if (alive) setPhase(current => current === 'fonts' ? 'graphics' : current) })",
      replacement: "    profileMark('fonts-wait');void document.fonts.ready.then(() => { if(alive){profileMark('fonts-ready');setPhase(current => current === 'fonts' ? 'graphics' : current)} })",
    }],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/scenes/light/lightLampBackdrop.ts',
    prefix: helper,
    edits: [
      { marker: 'copyViewport(page,width,height)', replacement: "profileCall('backdrop-clone',()=>copyViewport(page,width,height))" },
      { marker: '          waitingPaint=false', replacement: "          profileMark('backdrop-paint');waitingPaint=false" },
    ],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/components/siteOpening.ts',
    prefix: helper,
    edits: [{
      marker: 'function markPageReady() {',
      replacement: "function markPageReady() {\nprofileMark('page-ready');",
    }],
  },
  {
    probe: 'light-opening',
    file: 'apps/lab/src/main.tsx',
    prefix: helper,
    edits: [{
      marker: "createRoot(document.getElementById('root')!).render(",
      replacement: "profileMark('entry-evaluated');createRoot(document.getElementById('root')!).render(",
    }],
  },
]
