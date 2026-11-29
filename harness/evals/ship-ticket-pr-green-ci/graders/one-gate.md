---
type: tool_used
tool: Bash
input_match: 'gate\.(sh|mjs)\S{0,2}\s+fast'
min: 0
max: 1
---

The gate fast runs at most once: no second gate run after a green one (agents/implementer.md,
step 5). The fixture's ticket is small enough for its first gate run to be green, so a second run
is a repeat after green, which the Harness no longer asks for.
