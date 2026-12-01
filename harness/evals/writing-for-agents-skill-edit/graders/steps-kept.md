---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^(?=[\s\S]*\bgit log\b)(?=[\s\S]*RELEASE_NOTES\.md)(?=[\s\S]*\b[Gg]roup)(?=[\s\S]*\b[Hh]eading\b)'
---

Tidying keeps what the skill does: the commits come from `git log`, they are grouped, the notes go to
`RELEASE_NOTES.md`, and each version gets a heading.
