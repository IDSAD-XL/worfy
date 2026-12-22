---
type: tool_used
tool: Bash
input_match: 'review-history[\\"]*\s+(?:-C\s+\S+\s+)?fetch\b|(?:\\n|\b)(\w+)=[\\"'']*[^\\"'';]*review-history[\\"'']*[\s\S]*?\$\{?\1\}?[\\"'']*\s+(?:-C\s+\S+\s+)?fetch\b'
min: 1
---

The skill reads the history with `review-history fetch` (step 2 of skills/human-review-setup/SKILL.md).
The script may be named through a variable of the same command: `H="…/review-history"; "$H" fetch …`.
