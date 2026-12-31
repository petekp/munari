// probe:gpu-direct-media source patches — the edits that make each deliberate
// fault of the check. A run with DIRECT_MEDIA_FAULT=<name> serves the library
// with that edit, and faults.mjs names the cases that must then fail.
//
// Ownership: run.mjs serves these patches; faults.mjs declares what each
// must fail.

export const faults = {
  'bad-fit': { about: "A /gpu card draws nothing for an <img> or <video> whose object-fit is 'contain'" },
  'no-video-frames': { about: 'A /gpu card draws a playing <video> once and never asks for its next frame' },
  'no-media-box': { about: "A /gpu card draws its <img> or <video> over the whole card, not over the media element's own box" },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'gpu-direct-media',
    file: 'packages/core/src/paint/mediaFit.ts',
    edits: [{
      marker: "  if (fit === 'contain' || (fit === 'scale-down' && (naturalWidth > boxWidth || naturalHeight > boxHeight))) {",
      replacement: '  if (false) {',
      when: when('bad-fit'),
    }],
  },
  {
    probe: 'gpu-direct-media',
    file: 'packages/react/src/gpu/directMediaSource.ts',
    edits: [{
      marker: "const shouldRun = !disposed && inScene && !media.paused && !media.ended && 'requestVideoFrameCallback' in media",
      replacement: 'const shouldRun = false',
      when: when('no-video-frames'),
    }],
  },
  {
    probe: 'gpu-direct-media',
    file: 'packages/react/src/gpu/directMediaStyle.ts',
    edits: [{
      marker: '      w: mediaRect.width * invX,\n      h: mediaRect.height * invY,',
      replacement: '      w: cssW,\n      h: cssH,',
      when: when('no-media-box'),
    }],
  },
]
