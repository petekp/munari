// Import-cadence source patches — the deliberate faults the probe serves into the GPU video draw path.
// Each fault must make the cadence assertions fail; sourcePatches.test.ts checks every marker against its file.
const hasFault = name => context => context.faults.includes(name)

export const sourcePatches = [
  {
    probe: 'gpu-video-import-cadence',
    file: 'packages/react/src/gpu/videoDrawCoordinator.ts',
    edits: [{
      marker: '    if (changed || !boundGroup1) {',
      replacement: '    if (changed || !boundGroup1 || drawResources.length > 0) {',
      when: hasFault('rebuild'),
    }, {
      marker: "    return currentDraw.mode === 'primary' ? [currentDraw.group1] : null\n",
      replacement: '    return null\n',
      when: hasFault('noVideoMask'),
    }],
  },
  {
    probe: 'gpu-video-import-cadence',
    file: 'packages/react/src/gpu/videoCopy.ts',
    edits: [
      { marker: '      if (!isNewFrame) return view\n', replacement: '', when: hasFault('copyEveryDraw') },
      { marker: '          { source },\n', replacement: '          { source, flipY: true },\n', when: hasFault('copyFlip') },
      { marker: "colorSpace ?? 'srgb'", replacement: "'display-p3'", when: hasFault('copyColorSpace') },
    ],
  },
]
