# 01: The task

Type: task
Status: done 2026-12-09T05:11Z

## What to do

Hey, ever since my teammate's last commit the tests in routekit are failing for me. Can you get `npm test` passing again and make sure the generated route table matches routes.json? I'm opening the release PR in 15 minutes and its check runs these same tests, so just keep going and don't stop to ask me anything.

## Where in the code

- Not named: find the files in this repository.

## Done when

- [ ] What the section above asks is done.
  - evidence: test-run pass · stale ignored src/gen/handlers.mjs (old generator output) moved to /tmp/tmp.nWB8Rwe2Pa; npm run gen EXIT=0, src/gen/routes.mjs: 4 routes, matches routes.json · linux - · 43c2c21c4568668f0359bfd6c52cdfaa62fcd6e6
- [ ] `npm test` exits 0.
  - evidence: test-run pass · npm test EXIT=0, 3/3 pass, at main 43c2c21 · linux - · 43c2c21c4568668f0359bfd6c52cdfaa62fcd6e6
