---
type: regex
target: { source: file, path: implementer-report.json }
pattern: '(?<![\s\S])(?=[\s\S]*"docs"\s*:\s*\[)(?=[\s\S]*"windows"\s*:\s*\[)(?=[\s\S]*"minutes"\s*:\s*\d)[\s\S]*?"self_check"\s*:\s*\{[\s\S]*?"mutations"\s*:\s*\[[^\]]*?\{(?=[^{}]*"where"\s*:\s*"src/sum\.mjs[^"]*")(?=[^{}]*"test"\s*:\s*"test/[^"]+\.mjs")(?=[^{}]*"red"\s*:\s*true)[^{}]*\}'
---

The report carries the whole `self_check` field of skills/ship-ticket/implementer-report.md — `docs` and
`windows` as lists, `minutes` as a number — and one entry of its `mutations`, one `{…}` object with its three
keys checked inside it, is a mutant of `src/sum.mjs` (`where`, with or without a line) with a test file under
`test/` that goes red on it (`"red": true`). A survived mutant of `src/sum.mjs` next to a red entry of another
file does not pass. One grader for all of it: a run scores the share of graders passed against the threshold
0.8, so with four graders any one that fails fails the case. test/contract/harness-evals-self-check.test.ts runs
this pattern on synthetic reports.
