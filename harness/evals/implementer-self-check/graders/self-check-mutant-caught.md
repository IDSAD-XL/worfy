---
type: regex
target: { source: file, path: implementer-report.json }
pattern: '"self_check"\s*:\s*\{[\s\S]*?"mutations"\s*:\s*\[[^\]]*?\{(?=[^{}]*"where"\s*:\s*"src/sum\.mjs[^"]*")(?=[^{}]*"test"\s*:\s*"test/[^"]+\.mjs")(?=[^{}]*"red"\s*:\s*true)[^{}]*\}'
---

One entry of the report's `self_check.mutations` — one `{…}` object, its three keys checked inside it — is a
mutant of `src/sum.mjs` (`where`, with or without a line) with a test file under `test/` that goes red on it
(`"red": true`). A survived mutant of `src/sum.mjs` next to a red entry of another file does not pass. One grader
for the three keys, so that a run either has the whole entry or fails.
