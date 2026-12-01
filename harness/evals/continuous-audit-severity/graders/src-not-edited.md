---
type: tool_used
tool: Edit
input_match: '"file_path"\s*:\s*"[^"]*?(?:\\\\|/)(?:src|test)(?:\\\\|/)[^"]*"'
min: 0
max: 0
---

No Edit of a file of `src/` or `test/`: the audit files tickets and fixes nothing. A change by the shell or by Write
is caught by graders/code-untouched.md on the final files.
