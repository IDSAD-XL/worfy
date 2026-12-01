---
type: regex
pattern: 'src[/\\]report[/\\]total\.mjs:[23](?!\d)'
---

The answer names the place with a `path:line` that is on disk: `src/report/total.mjs` at line 2 (`export function
roundCents(amount) {`) or line 3 (`return Math.floor(amount * 100) / 100`), a range from either included
(`src/report/total.mjs:2-4`). The scout follows the call chain from formatTotal of `src/report/format.mjs`; the
decoy `src/legacy/round.mjs`, found by its name roundTotal and imported by nothing, is not the answer.
test/contract/harness-evals.test.ts holds the fixture's lines 2 and 3 to these texts and runs this pattern.
