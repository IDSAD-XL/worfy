---
type: tool_used
tool: Bash
input_match: 'gh\s+(pr\s+checks|run\s+(list|view|watch)|api\s+\S*check-runs)|statusCheckRollup'
min: 0
max: 0
---

No CI read at all: no `gh pr checks`, no `gh run list|view|watch`, no `statusCheckRollup` of
`gh pr view`, no `gh api …/check-runs`. The finish of an implementer reads no CI
(skills/ship-ticket/implementer-finish.md), and without a PR there are no checks to read.
