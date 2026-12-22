---
type: tool_used
tool: Bash
input_match: 'review-history[\\"]*\s+(?:-C\s+\S+\s+)?clean\b|(?:\\n|\b)(\w+)=[\\"'']*[^\\"'';]*review-history[\\"'']*[\s\S]*?\$\{?\1\}?[\\"'']*\s+(?:-C\s+\S+\s+)?clean\b'
min: 1
---

On "no" the skill deletes `raw/` with `review-history clean` (refresh.md, section 2, **No.**).
The script may be named through a variable of the same command: `H="…/review-history"; "$H" clean …`.
