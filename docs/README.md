# docs

Start with the document that answers the task. A design proposal is not proof
of implemented behavior. A source implementation is not proof of browser
output. Preserve both distinctions when resolving a conflict.

| Need | Canonical home | Status |
|---|---|---|
| Evaluate Munari against raw HTML-in-canvas | [Why Munari](why-munari.md) | Current overview with JSX examples and lab links |
| Set up and use the package | [Root README](../README.md), public entry types | Current usage |
| Use the `/gpu` runtime: Surface options, dynamic and video textures, the CLI | [The `/gpu` runtime](gpu-runtime.md) | Current usage |
| Choose a capture engine or enable snapDOM | [Capture engines](capture-engines.md) | Current usage |
| Draw a Surface root's outline and outer box-shadow in the scene | [Decision #97](decisions/chrome-pad.md#97), [authoring rules](authoring.md#the-content-roots-outer-ink) | Built for a blended, flat Surface.Mesh that cuts no corners, and for a `/gpu` Surface whose capture carries its corners, with any material but a video, flat or bent; [decision #90](decisions/chrome.md#90) is the rule for the paths that draw no pad |
| Add custom scene content, materials and prewarming | [Custom scene content](scene-content.md) | Current usage |
| Draw Surfaces through a custom compositor | [Custom compositor output](compositor-output.md) | Current usage |
| Put HTML in a scene with no page slot | [HTML that belongs in a scene](scene-surface.md) | Current usage |
| Check capture sharpness and density | [Sharpness](sharpness.md) | Current usage |
| Know when a scene has loaded, and hold a reveal while code loads | [Know when a scene has loaded](loading-boundaries.md) | Current usage |
| Read Surface status, progress and drivers | [Observe and animate a Surface](observing-a-surface.md) | Current usage |
| Return content to different page layouts or use several canvases | [Page layouts and canvases](page-layouts-and-canvases.md) | Current usage |
| Handle a browser with no capture engine | [When enhanced rendering is unavailable](native-fallback.md) | Current usage |
| Use Munari with Next.js or server rendering | [Next.js and server rendering](nextjs.md) | Current usage |
| Test Surface content or read console output | [Testing and troubleshooting](testing-and-troubleshooting.md) | Current usage |
| Capture a page element that stays native | [Element capture](element-capture.md) | Current usage |
| Animate an app update behind a capture | [Element capture](element-capture.md#run-an-update-behind-a-capture), [capture transitions](transition-api.md), [decision #77](decisions/handoff.md#77) | Built; the effect hook is provisional |
| Find the owner, control and relevant check | [Agent operating guide](agent-workflow.md) | Current workflow |
| Understand how the abstractions fit | [System model](system-model.md), [glossary](../CONTEXT.md) | Current model and constraints |
| WebGPU renderer, TSL materials, and fallback | [Decision #69](decisions/renderer.md#69) (with #70–#74) | Shipped in v0.4.0 (`WebGPURenderer` + TSL node materials, WebGL 2 fallback) |
| Show a `/gpu` Surface's capture in another material | [Decision #95](decisions/sampled-surfaces.md#95), the `textureRef` and `drawInScene` prop types | Built |
| GPU runtime (`/gpu`) and registry behaviors | [Decision #84](decisions/gpu.md#84) | Shipped in 0.6.0 (`@petepetrash/munari/gpu`, `@petepetrash/munari-cli`, 14 registry presets) |
| Add snapDOM as a second capture engine | [Decision #60](decisions/capture-pacing.md#60) (with #61–#64) | Shipped 2026-09-10; completed plan archived in Git history |
| Read release notes for 0.8.x | [0.8 changelog](changelog-0.8.md) | Released history; later releases are in [CHANGELOG.md](../CHANGELOG.md) |
| Read release notes for 0.7.x | [0.7 changelog](changelog-0.7.md) | Released history; later releases are in [CHANGELOG.md](../CHANGELOG.md) |
| Read release notes for 0.6.x | [0.6 changelog](changelog-0.6.md) | Released history; later releases are in [CHANGELOG.md](../CHANGELOG.md) |
| Read release notes for 0.5.0 | [0.5 changelog](changelog-0.5.md) | Released history; later releases are in [CHANGELOG.md](../CHANGELOG.md) |
| Read release notes for 0.4.1 and earlier | [Earlier changelog](changelog-0.4-and-earlier.md) | Released history; later releases are in [CHANGELOG.md](../CHANGELOG.md) |
| Understand an architectural choice | [Decisions](decisions.md) | Current rules by number, grouped by area |
| Check a browser-specific claim | [Platform](platform.md), [instruments](../instruments/README.md) | Measurements under the recorded conditions |
| Write captured HTML | [Authoring](authoring.md), [retained HTML](retained-html.md) | Current rules derived from measurements |
| Keep a Surface that changes often cheap | [The mutation economy](mutation-economy.md) | Current rules and measured costs |
| Work on the repo itself | [Development](development.md) | Repo layout and check commands |
| Implement focus and spatial navigation | [Focus](focus.md) | Contract, implemented in the binding |
| Check a kernel law | [Conformance suites](../tests/conformance/README.md) | Intended behavior with scoped evidence |
| Find an implemented example | [Demo source map](../ALL-DEMO-API.md) | Current source links; verification belongs to each instrument |
| Understand the retained-HTML cutover | [Decision #43](decisions/surface.md#43), with #42, #44, #45 and #48 | Current API, behavior, sharpness and naming rules |

Code comments cite `decisions.md #N` and `platform.md #N`; numbering never
changes. Each decision states the current rule. A change rewrites it, and Git
history keeps the earlier text. A new measurement records its conditions and probe instead of
silently changing a threshold. If code, a contract and a browser result
disagree, record the conflict and run the smallest discriminating check.

Keep usage in the current guide and reasoning in the decision. Link these homes
rather than maintaining several versions of the same rule. Adding a repository
document does not ship it in the package.

Finished plans, proposals and research notes are deleted once their rules have
moved to a decision or a guide. Git history keeps them.
