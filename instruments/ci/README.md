# Repeating a gate in CI

`repeat-gate.yml` runs one gate or fault check many times on one branch and
counts the results. Someone starts it by hand; it is never a required check.
Push the branch, then run this from its worktree:

```sh
git push origin "$(git commit-tree HEAD^{tree} -p HEAD -m 'Start repeat runs')":refs/heads/repeat/<name>
gh workflow run repeat-gate.yml --ref repeat/<name> -f branch=<branch> -f gate='gate:stress-page' -f count=10
gh run download <run id> -n repeat-gate-results -D <folder>
```

Never start it from `main` or from a pull request's branch. GitHub shows the
result on the commit the workflow starts from, so a repeat that broke would put
a red X on that commit, and the X follows it onto `main`. `gh` starts from
`main` when `--ref` is left out. The first command makes an empty commit on a ref of
its own to take the result; the jobs still test the commit at the tip of
`branch`. When the runs are done, delete the ref with
`git push origin --delete repeat/<name>`.

The gate must be one the workflow lists, written the same way, such as
`gate:lab-interactions LAB_PART=rest` or
`gate:fault -- stress-page finish-version-bump`. The list leaves out the
checks that measure file sizes, and gate:gpu-faults, which runs many faults.
Up to 15 runs get a job each, and a larger count, up to 150, shares 15 jobs. Every
job tests the commit the branch had when the workflow started. A run gets one
attempt and stops at 20 minutes.

Green does not mean that every run passed. The workflow ends green when every
run left a result, even when some of them failed, so read the counts. The first
line of its summary says how many runs failed, and each failed run leaves a
warning on the workflow's page. It ends red when the measurement itself broke:
a run left no result, an input was wrong or a job did not finish. A run that
crashed or ran past its limit counts as failed. A run whose job died, was
cancelled or uploaded nothing counts as missing. `results.json` in the
downloaded folder lists each run with its result, time and processor model, and
names the folder that holds a failed run's output and files. Start the workflow
again for more runs: rerunning its jobs is refused, because a rerun would
replace the first result.

A new gate or fault check becomes required only after 30 clean runs here, from
at least 10 jobs started at 3 separate times, with every fault caught on CI:

1. In the pull request that adds the check, add it to the list in
   `repeat-gate.yml`, with its settings. `repeatGate.test.ts` fails when the
   list and CI differ either way, so a check dropped from CI fails it too.
2. Start the workflow three times with a count of 10, each after the one
   before it has finished, with the commands above. The `repeat/<name>` ref
   holds your branch's files, so GitHub uses the branch's own list.
3. Do the same for each new fault check. It passes a run when its gate caught
   the fault.
4. List the run ids in the pull request, with the counts from each summary. One
   failed or missing run means the check is not ready: find the cause, fix it,
   and collect 30 new runs.

A 30-run count misses rare failures. A check that fails 1% of the time passes
30 runs 74% of the time, and one that fails 10% of the time passes 4% of the
time.
