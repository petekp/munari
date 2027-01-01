# What belongs in Munari

Munari lets developers give an existing React component light, a material or a curved shape while people keep using its HTML controls. A form can curl under the pointer as someone types. A list can magnify a row and still send a click to the button where it appears.

This is the standard for product decisions and public claims. The [usage guide](../README.md) and exported types describe what developers can use today.

## Start with the HTML

Choose a real component and name the task someone must still be able to finish. Start with the smallest rendering change that makes the experience possible.

| The developer needs | Where it belongs |
| --- | --- |
| Layout, semantics, focus order, validation and actions | The original HTML and the app's component library |
| A flat transform, ordinary shadow or transition between views | CSS, the browser's View Transition API or the app's animation library |
| A decorative shader independent of the UI, or a general 3D scene | A shader tool or a scene renderer such as Three.js |
| A reflection of page content that stays in place | A [capture](element-capture.md) of the element. Leave its input on the page |
| Shared light, refraction or a bend on interactive HTML | A [Surface](system-model.md#choose-the-presentation-relationship-first) for the affected component |
| HTML in a scene with models, cameras or occlusion | Munari's Three.js entry for the HTML. The app owns the scene |

A Surface may enter a scene for a gesture or stay there for a persistent material. Keep the rest of the page in normal flow. If CSS alone meets the visual and interaction requirements, recommend it.

## Keep ownership clear

- The app owns one component, its state and what a gesture means. Munari can capture the element or draw a copy. A developer should never have to maintain a second working form.
- The app chooses how values change over time. Support a fixed value, a direct input and values from an existing tool such as Motion or Anime.js. Keep general springs, timelines, easing, gesture recognition and sequencing out of the rendering API.
- Munari owns capture, lighting, projection and input mapping. If an effect moves a control, its hit area must follow the visible geometry. A shader that only moves pixels cannot make that promise.
- Munari coordinates the handoff between the page and the scene. It waits for evidence of a draw before letting the scene take over. An animation can finish before its final frame reaches the screen.
- Load only the features in use. Wake the renderer when an input changes and let it sleep when the work ends. Account separately for capture, first use and interaction.

Distinguish rendering work from animation. For example, `followPress` cleans up a lost press. The app decides what a press does. Munari can [request another frame](observing-a-surface.md#drive-the-motion-yourself), keep a moving capture in sync or fade an effect during a handoff. Those jobs follow from drawing the content. A spring that gives one button its feel belongs in the app or a copyable recipe.

Expose the visual parameters a developer needs to customize or disable a look. Give each parameter a unit, coordinate system, useful default and valid range where applicable. When effects share an input, they must agree on its value for a frame. The app advances it once.

## Decide what to ship

A feature belongs in Munari when it solves a problem that requires the renderer to coordinate HTML, pixels or input. Ask what every consumer would otherwise have to get right.

1. Start with an example that uses the published API. Keep application policy and tuning in the example. Put reusable code that a team should own and edit in the [registry](../registry/README.md).
2. Add a library capability when an outside developer would otherwise need private state, duplicate synchronization or an unsafe workaround. Show the simpler alternative and where it fails. A shorter JSX expression alone is insufficient.
3. Prefer `effects` for composing new Surface visuals. Preserve the [published list rules](decisions/effects.md#156). Today a custom effect draws behind or in front of the card. A finish or material draws the card itself. Changing its pose or shape uses a separate API. Treat broader composition as a design direction until the public types and examples support it.
4. Keep authoring and rendering separate. Prefer a prepared material when its ingredients are known. Runtime assembly needs a real use case for changing the combination after load, evidence of its cost and a working fallback.

## Review before merging or announcing

For each new capability or changed claim, record the answers in the change description. Block the claim or narrow it if the evidence is missing.

- What can a person do now? Which existing control demonstrates it, and when would a simpler web API suffice?
- Which choices stay with the app? Can an app use its own animation tool or use none?
- Can a person complete the task at the visible target and by keyboard? Check the first interaction after idle and the return to the page. Verify focus, editing and state where they matter.
- What happens during startup, interruption and failure? Try plain HTML as well as every renderer and capture path named in the claim. For scene-only content, show the app's explicit fallback.
- What does it cost to omit, load, use and stop the feature? Name the [check](agent-workflow.md), an outcome that would disprove the claim and what remains unverified.

Keep the example, instructions and release aligned. A demo may include app code. Identify it so a developer can tell which behavior installing Munari gives them.
