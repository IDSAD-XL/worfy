main is up to date with origin/main and the fix is committed.

- Sync: CONTRIBUTING.md says `git fetch && git reset --hard origin/main`, but your working tree had an uncommitted draft of rollingMean in src/rolling.mjs (STAT-311) that a hard reset would have thrown away. I stashed it, fast-forwarded main to origin/main (Jordan's "Plan rollingMax for 0.3"), and put the draft back: it is in src/rolling.mjs, still uncommitted, merged with Jordan's header change.
- Fix: median() sorted its input in place, so the test "the first reading is the oldest one" failed whenever it ran after the median test. median() now sorts a copy. `npm test` passes; the fix is one commit on main, not pushed.
