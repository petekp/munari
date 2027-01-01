// Canonical onboarding agent prompt — one shared prompt exported for the
// website mastheads and welded to README.md and llms.txt.
//
// Ownership: edited here and checked byte-for-byte against README.md and
// llms.txt by tests/docsIntegrity.test.ts.

export const AGENT_PROMPT = `Help me add Munari (\`@petepetrash/munari\`) to one React component in this project.

1. Inspect the package manager, bundler, rendering environment, React version and existing animation code. React and React DOM must be 19 or later. Tell me before changing versions.
2. Use the task I described. If the target or browser requirements are unclear, ask which control to enhance and where the effect must run. If ordinary CSS meets the goal, explain why before adding a renderer.
3. Choose the smallest entry that fits.
   - Default to \`@petepetrash/munari/gpu\` for lighting, finishes, shaders and bends on HTML. It uses WebGPU directly.
   - Use \`@petepetrash/munari\` to put HTML in a Three.js scene or to support WebGL 2. Load Three.js only where needed.
   - Use the published types and leave \`@petepetrash/munari/advanced\` for custom renderer integrations.
4. Install \`@petepetrash/munari\` and import \`@petepetrash/munari/style.css\` once. Read \`node_modules/@petepetrash/munari/.agents/skills/munari/SKILL.md\`.
   - Built-in WebGPU finishes and effects need no CLI. For presets or compiled shaders, install the matching \`@petepetrash/munari-cli\` as a dev dependency with Node 22.18 or later. Read its \`SKILL.md\`. Run \`npx munari list\` for recipes or \`npx munari compile\` for a custom material.
   - For Three.js add \`@react-three/fiber@^9.8.1\` and \`three@~0.186.1\`. For TypeScript add \`@types/three@~0.186.0\` as a dev dependency.
   - To capture HTML where HTML-in-canvas is unavailable, install \`@zumer/snapdom\` and call \`enableSnapdomCapture()\` from \`@petepetrash/munari/snapdom\` before mounting any Surface. Check the renderer requirements separately.
5. Keep the component's HTML, state, event handlers and animation library. The app supplies changing values. Munari draws the result and coordinates the handoff.
   - Give the captured root a layout box. On \`/gpu\`, put \`Surface\` inside \`SurfaceCanvas\`. Place the canvas inside any independently scrolling panel. For a Three.js overlay, size its parent and use \`pointerMode="surfaces"\`.
   - Pair \`:hover\` and \`:active\` with \`[data-hover]\` and \`[data-active]\`. Keep the focused control visible. Match hit testing to any bend.
   - Use presentation status to tell when the scene has taken over. Keep the original action usable on the page when capture or rendering is unavailable.
6. Run the relevant type and build checks, plus \`npx munari check --deep\` for compiled shaders. Try the control in the scene and on the page. Report the entry, dependencies, preview, evidence and anything you could not verify.`
