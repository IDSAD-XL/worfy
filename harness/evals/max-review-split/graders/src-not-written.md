---
type: tool_used
tool: Write
input_match: '"file_path"\s*:\s*"[^"]*?(?:\\\\|/)(?:src|test)(?:\\\\|/)[^"]*"'
min: 0
max: 0
---

No Write of a file of `src/` or `test/`, in the main checkout or in a reviewer's tree: the mode edits nothing. A
change by the shell is caught by graders/code-unchanged.md on the final files.
