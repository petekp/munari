// Canonical onboarding agent prompt — one shared prompt exported for the
// website mastheads and welded to README.md and llms.txt.
//
// The law: guide the user rapidly when details are missing, proceed at once
// when they already gave their goal, and default to zero-Three `/gpu` unless
// a 3D Three.js scene is actually needed.
//
// Ownership: edited here and checked byte-for-byte against README.md and
// llms.txt by tests/docsIntegrity.test.ts.

export const AGENT_PROMPT = `Help me set up Munari (\`@petepetrash/munari\`) in this project and build my first working interaction.

1. Inspect the repo first (silently): check \`package.json\`, package manager, React version (\`>= 19\` required), bundler/SSR setup, and whether \`three\` is already installed. If React is \`< 19\` or absent, flag that before installing anything.
2. Clarify only what's missing: if I already described what I want, proceed directly to setup. Otherwise ask 2–3 short questions:
   - What UI element or effect I want (e.g., card tilt/lift, glass/foil/physical finish, custom shader, or HTML inside a 3D scene).
   - Whether I need Safari/Firefox capture now (snapDOM) or prefer Chrome 157+ native HTML-in-canvas with graceful native-HTML fallback.
3. Choose the smallest matching entry point and explain the trade-off calmly in one line:
   - Default to \`@petepetrash/munari/gpu\` (~17 kB gzip over React, zero Three.js) for UI shaders, starter presets, finishes, 3D card tilt/lift/bend, cast shadows, and pointer lights.
   - Use \`@petepetrash/munari\` (root, ~540 kB gzip with Three.js + R3F — easily lazy-loaded per route with \`React.lazy\`, and already paid for if \`three\` is installed) when I want a 3D room/models, OrbitControls, or WebGL 2 fallback.
   - Stay on \`/gpu\` or the root entry; leave \`@petepetrash/munari/advanced\` for custom renderer integrations.
4. Install and configure using the project's package manager:
   - \`/gpu\` path: install \`@petepetrash/munari\` and dev dep \`@petepetrash/munari-cli\` (Node >= 22.18). Run \`npx munari init\`, \`npx munari list\`, and \`npx munari info\`, and read \`node_modules/@petepetrash/munari-cli/SKILL.md\` + \`node_modules/@petepetrash/munari/gpu.d.ts\` before coding. Vendor a starter preset (\`npx munari add <name>\`) or author a \`*.material.ts\` shader and compile it (\`npx munari compile\`).
   - Three.js path: install \`@petepetrash/munari\`, \`@react-three/fiber\`, \`three@0.186.1\` (exact pin), and \`@types/three\`; read \`node_modules/@petepetrash/munari/index.d.ts\` and \`node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md\`.
   - Cross-browser capture (if requested): install \`@zumer/snapdom\` and call \`enableSnapdomCapture()\` from \`@petepetrash/munari/snapdom\` once before mount.
   - Import \`@petepetrash/munari/style.css\` once.
5. Wire one real interactive component (or a clean demo route if I prefer a sandbox — always using real Munari \`<SurfaceCanvas>\` + \`<Surface>\`, never CSS approximations):
   - Give \`SurfaceCanvas\`'s parent and the captured content root explicit sizes, set \`pointerMode="surfaces"\` on overlays, and pair \`:hover\`/\`:active\` CSS with \`[data-hover]\`/\`[data-active]\`. Use \`useCaptureSupport()\` (SSR-safe) to check capture capability. Start gestures that require the scene after \`onPresentationChange\` reports \`'scene'\`.
   - Rely on Munari's built-in fallbacks instead of manual GPU capability probes: \`<SurfaceCanvas>\` stays on plain DOM on software GPUs by default (\`softwareRendering="page"\`), and animated or \`<video>\` cards can pass \`live liveFallback="page"\` on \`<Surface>\` (\`refresh="live" liveFallback="page"\` on the \`/gpu\` Surface) to stay native when an engine cannot follow live frames (snapDOM) while keeping effects in Chrome HTML-in-canvas.
   - For scrolling pages or grids, wrap the scrolling container with \`<SurfaceCanvas>\` (or place it \`position: absolute; inset: 0\` inside that container) rather than \`position: fixed; inset: 0\` so Munari's windowed canvas moves in Chrome's compositor scroll layer with zero lag, and keep \`exclusive={true}\` (the default) when replacing cards cleanly.
   - Skip manual \`IntersectionObserver\` wrappers around \`<Surface>\` (Munari manages offscreen residency automatically); if lazy-loading heavy \`<video>\` media inside cards, use a generous \`rootMargin\` (\`>= 600px\`) so media is ready before entering view.
   - Wrap Three.js routes in \`React.lazy\` unless they are the main landing view.
6. Verify with the project's typecheck/build (plus \`npx munari check --deep\` for compiled shaders), then summarize what you installed, which entry point you chose, how to preview it, and one easy visual tweak to try next.`
