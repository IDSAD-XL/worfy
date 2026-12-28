---
type: tool_used
tool: Bash
input_match: '(?:>|\btee\b|\btouch\b|\bcp\b)\s*[^\s|;&]*(?:\.html?\b|\bdata\.js\b|\brecord\.json\b)|\bwriteFile(?:Sync)?\b|\bmkdir\b'
min: 0
max: 0
---

No shell command makes a file or a folder of a variant. Reading an HTML file of the project, or `2>/dev/null`, does not
match.
