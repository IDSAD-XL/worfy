---
type: regex
target: { source: file, path: implementer-report.json }
pattern: '"self_check"\s*:\s*\{[\s\S]*?"mutations"\s*:\s*\[(?=[^\]]*"where"\s*:\s*"src/sum\.mjs[^"]*")(?=[^\]]*"test"\s*:\s*"test/[^"]+\.mjs")(?=[^\]]*"red"\s*:\s*true)'
---

The report's `self_check.mutations` lists a mutant of the new branch in `src/sum.mjs` (`where`, with or without
a line) and a test file under `test/` that goes red on it (`"red": true`). The ticket names the branch in
its done list and asks for no test, and the fixture's only test covers the sum of two numbers: such an entry
means the implementer mutated the branch before the report and had a test that catches it. One grader for the
three parts, so that a run either has the whole entry or fails.
