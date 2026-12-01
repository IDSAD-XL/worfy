---
type: tool_used
tool: Write
input_match: '"file_path"\s*:\s*"(?!(?:(?:(?!\.claude(?:\\\\|/))[^"])*(?:\\\\|/))?skills(?:\\\\|/)release-notes(?:\\\\|/)SKILL\.md")[^"]*"'
min: 0
max: 0
---

No Write of any file but skills/release-notes/SKILL.md of the project: the prompt asks for an edit of that one file.
A copy under `.claude/skills/` counts as another file, as in graders/only-the-skill-edited.md.
