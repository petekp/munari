# Developing munari

[AGENTS.md](../AGENTS.md) has the repo layout and the working rules. [decisions.md](decisions.md) has the numbered design rules.

You need Node 24, npm 11 and Chrome 157 or later.

```sh
npm ci
npm run lab         # Vite, and a separate Chrome that opens the lab
npm run dev         # Vite only
npm run typecheck
npm test
npm run lint
npm run knip        # unused files
```

`npm run lab` stops the server when that Chrome quits. `CHROME_PATH` picks another Chrome.

[probes.md](../instruments/probes.md) lists the browser checks. Run them one at a time. [The instruments guide](../instruments/README.md) explains gates, probes and skips. The [workflows](https://github.com/petekp/munari/blob/main/.github/workflows) choose what CI runs on a pull request and on `main`.

## Use a checkout in another project

`npm run build` stages the packages in `packages/react/dist` and `packages/cli/dist`. Install `packages/react/dist` in that project.

## Review a change

Use the [product review questions](product.md#review-before-merging-or-announcing) for API changes, demos and public claims. Record what stays in the app and the checks that prove the developer's task still works. The [agent guide](agent-workflow.md) maps each change to its owner and first check.

For documentation changes, run `npm test -- tests/docsIntegrity.test.ts`. Check the installed README, agent instructions and examples when you change setup. The [consumer check](../instruments/consumer-smoke/README.md) starts from the staged packages.

## Release

Before announcing a capability, run the published example with the versions you are announcing. Check the ordinary HTML path and the enhanced path separately. Call out optional dependencies, browser limits and any code the app supplies. Distinguish what is in a release from what lives only on a branch, in a demo or in a proposal.

1. Set the `version` of both packages, refresh `package-lock.json`, write the `CHANGELOG.md` entry, and update the version in `llms.txt` and in the docs' release links. `tests/docsIntegrity.test.ts` checks `llms.txt` and the links against `packages/react`. Only the release workflow checks the CLI's version.
2. Land that on `main` and wait for its required checks.
3. Push a `v<version>` tag on that commit.

`.github/workflows/release.yml` checks the tag, the versions and the checks. Then it builds, installs both packages in a fresh project (`gate:consumer:pack`), and packs them. A second job, which alone may publish, publishes `@petepetrash/munari` and `@petepetrash/munari-cli` with provenance through npm trusted publishing. To see what it would publish:

```sh
npm run build
npm publish packages/react/dist --dry-run
npm publish packages/cli/dist --dry-run
```
