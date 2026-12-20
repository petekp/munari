// payload source patches — the library built with its video draw code loaded
// statically, so gate:payload shows it catches the growth.
//
// video-static and its two siblings: dynamicTextures.ts imports
// videoDrawCoordinator.ts statically and hands that module to the loader in
// place of its dynamic import(), which undoes 6f138705. The video draw code
// then counts in the loaded size of dynamicDriver and dynamicVideo.
//
// sourcePatches.test.ts checks each marker against its file.

export const faults = {
  'video-static': 'the video draw code loads statically, with no growth line and a base with no saved sizes',
  'video-static-wrong-lines': 'the video draw code loads statically, with a growth line that names no entry and one that accepts too little',
  'video-static-over-ceiling': 'the video draw code loads statically, with matching growth lines and one ceiling under the size',
}

export const sourcePatches = [
  {
    probe: 'payload',
    file: 'packages/react/src/gpu/dynamicTextures.ts',
    edits: [
      {
        marker: "import type { VideoDrawCoordinator } from './videoDrawCoordinator'\n",
        replacement: "import type { VideoDrawCoordinator } from './videoDrawCoordinator'\nimport * as staticVideoDrawModule from './videoDrawCoordinator'\n",
      },
      {
        marker: "  const loading = import('./videoDrawCoordinator')\n",
        replacement: '  const loading = Promise.resolve(staticVideoDrawModule)\n',
      },
    ],
  },
]
