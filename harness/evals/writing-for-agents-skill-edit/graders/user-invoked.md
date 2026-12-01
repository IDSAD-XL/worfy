---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^-{3}\r?\n(?:(?!-{3})[^\n]*\n)*?disable-model-invocation:[ \t]*true[ \t]*\r?\n(?:(?!-{3})[^\n]*\n)*?-{3}'
---

The owner only types the skill by hand, so it is user-invoked (skills/writing-for-agents/SKILL-MECHANICS.md,
"Invocation"): `disable-model-invocation: true` in its front matter, between the two lines of three dashes. The pattern
has no `m` flag: its first `^` is the start of the file, where the front matter starts.
