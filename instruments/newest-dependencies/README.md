# Newest dependencies

A daily workflow (`newest-dependencies.yml`) installs the newest releases of Munari's dependencies and runs the install check and some browser checks. It blocks nothing. A green run means every check gave an answer, not that every check passed.

To run it here:

```sh
node instruments/newest-dependencies/plan.mjs
NEWEST_RELEASES='[{"name":"@zumer/snapdom","from":"3.11.0","to":"3.11.1"}]' node instruments/newest-dependencies/run.mjs
NEWEST_RESULT='<the result= line>' RUN_URL=local node instruments/newest-dependencies/report.mjs --dry-run
npm ci
```

`run.mjs` replaces packages in `node_modules`, and the last `npm ci` puts them back.
