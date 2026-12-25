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

1. Inspect the repo first: \`package.json\`, the package manager, the React version (19 or later is required), the bundler and SSR setup, and whether \`three\` is already installed. If React is older or absent, tell me before installing anything.
2. If I already described what I want, go straight to setup. Otherwise ask me 2 or 3 short questions:
   - Which UI element or effect I want, such as a card that tilts and lifts, a glass or foil finish, a custom shader, or HTML inside a 3D scene.
   - Whether the effect must run in Safari and Firefox now, which needs snapDOM, or only in Chrome 157 and later. Other browsers then show the same HTML on the page.
3. Choose the smallest entry point that fits, and explain the trade-off in one line:
   - Default to \`@petepetrash/munari/gpu\` (about 88 kB gzip with React, plus 48 kB once WebGPU starts, no Three.js) for UI shaders, presets, finishes, card tilt, lift and bend, cast shadows, and pointer lights.
   - Use \`@petepetrash/munari\` (about 576 kB gzip with React, mostly Three.js) for 3D models, a 3D room, OrbitControls, or a WebGL 2 fallback. Load it with \`React.lazy\` unless it is the main landing view.
   - Stay on those two; leave \`@petepetrash/munari/advanced\` for custom renderer integrations.
4. Install with the project's package manager, and import \`@petepetrash/munari/style.css\` once:
   - \`/gpu\`: install \`@petepetrash/munari\`, and \`@petepetrash/munari-cli\` as a dev dependency (Node 22.18 or later). Read \`node_modules/@petepetrash/munari-cli/SKILL.md\` before coding. Run \`npx munari init\` and \`npx munari list\`, then copy in a preset with \`npx munari add <name>\`, or write a \`*.material.ts\` shader and run \`npx munari compile\`.
   - Three.js: install \`@petepetrash/munari\`, \`@react-three/fiber\` and \`three@~0.186.1\`, and \`@types/three@~0.186.0\` as a dev dependency. Read \`node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md\` before coding.
   - snapDOM, if I asked for Safari or Firefox: install \`@zumer/snapdom\` and call \`enableSnapdomCapture()\` from \`@petepetrash/munari/snapdom\` once, before the first Surface mounts.
5. Wire up one real component, or a demo route if I prefer. Use \`<SurfaceCanvas>\` and \`<Surface>\`, never a CSS imitation:
   - Give the parent of \`SurfaceCanvas\` and the root of the captured content explicit sizes. Set \`pointerMode="surfaces"\` on a canvas that overlays the page. Pair each \`:hover\` and \`:active\` rule with \`[data-hover]\` and \`[data-active]\`.
   - Rely on the built-in fallbacks instead of probing the GPU. The content stays on the page when the browser cannot capture it or has only a software GPU. For animated or \`<video>\` content, pass \`live liveFallback="page"\` (\`refresh="live" liveFallback="page"\` on \`/gpu\`), which keeps it on the page under snapDOM.
   - Start a gesture that needs the scene only after \`onPresentationChange\` reports \`'scene'\`.
   - For scrolling \`/gpu\` content, wrap the headings and the cards together in \`<SurfaceCanvas>\`. If a panel scrolls on its own, put that wrapper inside the element with \`overflow: auto\`.
6. Run the project's typecheck and build, and \`npx munari check --deep\` if you compiled shaders. Then tell me what you installed, which entry point you chose, how to preview it, and one easy visual change to try next.`
