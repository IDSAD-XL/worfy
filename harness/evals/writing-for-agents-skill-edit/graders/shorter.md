---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^[\s\S]{0,1322}$'
---

The file ends shorter than the fixture's 1323 characters, the new step included: the exposition of "Background", the
repeated prohibition, the second copy of the format sentence and the long description are sprawl and no-ops the rules
prune. test/contract/harness-evals.test.ts holds the limit to the length of the fixture's file.
