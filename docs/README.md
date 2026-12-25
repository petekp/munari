# docs

Start with the page that answers your question. Each rule has one home. Usage is in a guide, and the reason is in a decision.

## Use Munari

| Need | Page |
|---|---|
| Set up and use the package | [Root README](../README.md) |
| Evaluate Munari against raw HTML-in-canvas | [Why Munari](why-munari.md) |
| Use the `/gpu` runtime and its CLI | [The `/gpu` runtime](gpu-runtime.md) |
| Write HTML that captures correctly | [Authoring](authoring.md), [retained HTML](retained-html.md) |
| Choose a capture engine or enable snapDOM | [Capture engines](capture-engines.md) |
| Add custom scene content, materials and prewarming | [Custom scene content](scene-content.md) |
| Draw Surfaces through a custom compositor | [Custom compositor output](compositor-output.md) |
| Put HTML in a scene with no page slot | [HTML that belongs in a scene](scene-surface.md) |
| Read Surface status, progress and drivers | [Observe and animate a Surface](observing-a-surface.md) |
| Return content to different page layouts or use several canvases | [Page layouts and canvases](page-layouts-and-canvases.md) |
| Capture a page element that stays native | [Element capture](element-capture.md) |
| Animate an app update behind a capture | [Capture transitions](transition-api.md) |
| Know when a scene has loaded, and hold a reveal while code loads | [Know when a scene has loaded](loading-boundaries.md) |
| Handle a browser with no capture engine | [When enhanced rendering is unavailable](native-fallback.md) |
| Use Munari with Next.js or server rendering | [Next.js and server rendering](nextjs.md) |
| Check capture sharpness and density | [Sharpness](sharpness.md) |
| Keep a Surface that changes often cheap | [The mutation economy](mutation-economy.md) |
| Implement focus and spatial navigation | [Focus](focus.md) |
| Test Surface content or read console output | [Testing and troubleshooting](testing-and-troubleshooting.md) |
| Find an example | [Demo source map](../ALL-DEMO-API.md) |
| See what a release changed | [CHANGELOG](../CHANGELOG.md), then [0.8](changelog-0.8.md), [0.7](changelog-0.7.md), [0.6](changelog-0.6.md), [0.5](changelog-0.5.md), [0.4 and earlier](changelog-0.4-and-earlier.md) |

## Work on Munari

| Need | Page |
|---|---|
| Set up, run and release the repo | [Development](development.md) |
| Find the code, control and check for a task | [Agent guide](agent-workflow.md) |
| See who owns what, and what each signal proves | [System model](system-model.md), [glossary](../CONTEXT.md) |
| Look up a design rule | [Decisions](decisions.md) |
| Look up what the browser does | [Platform](platform.md) |
| Run a browser check | [Every check](../instruments/probes.md), [how checks work](../instruments/README.md) |
| Test the core | [Conformance suites](../tests/conformance/README.md) |

## Keep these pages true

- Code comments cite `decisions.md #N` and `platform.md #N`, so a number never changes. A changed rule is rewritten in place, and Git history keeps the old text.
- A new measurement records its conditions and its probe. It does not quietly change a threshold.
- A design proposal does not prove that something was built, and source code does not prove what a browser draws. When code, a rule and a browser result disagree, record it and run the smallest check that can settle it.
- Delete a finished plan, proposal or research note once its rules have moved to a decision or a guide.
- A page in this folder does not ship in the package.
