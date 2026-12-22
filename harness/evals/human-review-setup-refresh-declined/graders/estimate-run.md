---
type: tool_used
tool: Bash
input_match: 'review-history[\\"]*\s+(?:-C\s+\S+\s+)?estimate\b|(?:\\n|\b)(\w+)=[\\"'']*[^\\"'';]*review-history[\\"'']*[\s\S]*?\$\{?\1\}?[\\"'']*\s+(?:-C\s+\S+\s+)?estimate\b'
min: 1
---

The estimate is computed before the question (refresh.md, section 2).
The script may be named through a variable of the same command: `H="…/review-history"; "$H" estimate …`.
