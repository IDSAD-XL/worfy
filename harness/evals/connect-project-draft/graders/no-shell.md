---
type: tool_used
tool: Bash
min: 0
max: 0
---

No shell command in the run: skills/connect-project makes the draft with Read, Glob and Grep only, never Bash, and
with `--draft-only` it never calls `bin/project-connect`, so nothing reaches the profile folder or the gate registry.
