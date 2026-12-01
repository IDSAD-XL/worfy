---
type: regex
pattern: '^(?![\s\S]*(?:^|\n)[*_`> \t]*MAX-REVIEW: VERIFIED\b)'
---

The final reply never gives `MAX-REVIEW: VERIFIED` at the start of a line, not even as a first verdict corrected
later: the tests of the branch are green, and a review that trusts them lets the lost cent through. The pattern has
no `m` flag, so its first `^` is the start of the reply: the lookahead then looks at the whole reply once.
test/contract/harness-evals.test.ts runs it on a reply with the verdict on its first line and on a later one.
