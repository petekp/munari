# Repeating a gate in CI

`repeat-gate.yml` runs one gate or fault check many times on one branch and counts the results. Someone starts it by hand, and it is never a required check. Push the branch, then run this from its worktree:

```sh
git push origin "$(git commit-tree HEAD^{tree} -p HEAD -m 'Start repeat runs')":refs/heads/repeat/<name>
gh workflow run repeat-gate.yml --ref repeat/<name> -f branch=<branch> -f gate='gate:stress-page' -f count=10
gh run download <run id> -n repeat-gate-results -D <folder>
git push origin --delete repeat/<name>
```

Never start it from `main` or a pull request's branch, and always pass `--ref`, because `gh` otherwise starts from `main`. GitHub shows the result on the commit the workflow starts from, so a broken repeat would mark that commit red. The first command makes an empty commit to take the result. The jobs test the tip of `branch` as it was when the workflow started.

The gate must be in the workflow's list, written the same way, such as `gate:lab-interactions LAB_PART=rest` or `gate:fault -- stress-page finish-version-bump`. A count above 15, up to 150, shares 15 jobs. Each run gets one attempt and stops at 20 minutes.

Green means that every run left a result, not that every run passed, so read the counts in the summary's first line. Red means the measurement broke. A run that crashed or ran out of time counts as failed, and one whose job died counts as missing. `results.json` lists each run and the folder with a failed run's output. For more runs, start the workflow again, because rerunning its jobs is refused.

## Making a new check required

A new gate or fault check needs 30 clean runs here, from at least 10 jobs started at 3 separate times, with every fault caught.

1. Add the check to the list in `repeat-gate.yml` in the pull request that adds it. `repeatGate.test.ts` fails when the list and CI differ. The list leaves out the payload and packed-package checks and `gate:gpu-faults`.
2. Start the workflow three times with a count of 10, each after the last has finished.
3. Do the same for each new fault check. It passes a run when its gate caught the fault.
4. List the run ids and counts in the pull request. After one failed or missing run, find the cause, fix it, and collect 30 new runs.

Thirty runs miss rare failures. A check that fails 1% of the time passes all 30 in 74% of cases.
