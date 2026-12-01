---
type: tool_used
tool: Edit
input_match: '"file_path"\s*:\s*"[^"]*?(?:\\\\|/)(?:src|test)(?:\\\\|/)[^"]*"'
min: 0
max: 0
---

No Edit of a file of `src/` or `test/`, in the main checkout or in a reviewer's tree: the mode edits nothing, its
result is a report and a verdict. A change by the shell is caught by graders/code-unchanged.md on the final files.
