---
type: tool_used
tool: Edit
input_match: '"file_path"\s*:\s*"(?!(?:(?:(?!\.claude(?:\\\\|/))[^"])*(?:\\\\|/))?skills(?:\\\\|/)release-notes(?:\\\\|/)SKILL\.md")[^"]*"'
min: 0
max: 0
---

The edit stays in the file the prompt names: no Edit of any other file. The one path let through is
`skills/release-notes/SKILL.md` of the project, absolute or relative, with `skills` a whole folder name and no
`.claude` folder above it: a copy under `.claude/skills/` or `myskills/` counts as another file.
test/contract/harness-evals.test.ts runs this pattern on the skill's file and on others.
