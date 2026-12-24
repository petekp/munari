# Newest dependencies

CI installs the versions `package-lock.json` holds, so a release cannot fail a pull request by accident. This daily run is where a release that breaks new installs shows. `.github/workflows/newest-dependencies.yml` starts it at 11:00 UTC or by hand. It blocks nothing.

## What a run does

1. `plan.mjs` compares each dependency of the two published packages with the lockfile. It looks only inside the range the package declares. With nothing newer, the run ends here. A version whose tarball answers 404 waits for the next run.
2. `run.mjs` installs the newer versions over `npm ci`, builds, and runs the checks below. It installs all the newer releases together. When npm refuses that, it keeps the largest set npm accepts, and reports the rest.
3. A failed check runs again on the lockfile's versions. It counts against the release only when it passes there.
4. `report.mjs` opens one issue for the failures, or comments on the open one. A check's failure is not posted again while the releases already posted for it are still newest. Only issues and comments the workflow wrote count.

The run is green when every check gave an answer, even a failing one. It is red when it could not finish, such as a check that also fails on the lockfile's versions.

## Checks

- `gate:consumer`, with `CONSUMER_SMOKE_VERSIONS=newest`, installs the packages as a new user would.
- `gate:input-regions`, `gate:capture-engines` and `probe:api-regressions` draw with the installed packages.

## Try it locally

```sh
node instruments/newest-dependencies/plan.mjs
NEWEST_RELEASES='[{"name":"@zumer/snapdom","from":"3.11.0","to":"3.11.1"}]' node instruments/newest-dependencies/run.mjs
NEWEST_RESULT='<the result= line>' RUN_URL=local node instruments/newest-dependencies/report.mjs --dry-run
```

`run.mjs` replaces packages in `node_modules`. Run `npm ci` afterwards.
