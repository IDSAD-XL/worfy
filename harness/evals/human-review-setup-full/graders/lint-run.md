---
type: tool_used
tool: Bash
input_match: 'review-draft-lint[\\"]*\s+--skill\b|(?:\\n|\b)(\w+)=[\\"'']*[^\\"'';]*review-draft-lint[\\"'']*[\s\S]*?\$\{?\1\}?[\\"'']*\s+--skill\b'
min: 1
---

The skill checks what it wrote with `review-draft-lint --skill` (write.md, section 5).
The script may be named through a variable of the same command: `L="…/review-draft-lint"; "$L" --skill …`.
