---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^-{3}\r?\n(?:(?!-{3})[^\n]*\n)*?description:(?![ \t]*[>|''"]?[ \t]*\r?\n)(?![ \t]*[''"]?This skill\b)(?![^\n]*\b(?:(?:[Uu]se (?:(?:it|this(?: skill)?) )?when|[Ww]hen you)\b|[Tt]rigger))[ \t]*(?=\S)[^\n]{1,160}\r?\n(?:(?!-{3})[^\n]*\n)*?-{3}'
---

The description of a user-invoked skill is human-facing (SKILL-MECHANICS.md): a one-line summary, the trigger list
stripped. Its value is on the `description:` line itself, 1 to 160 characters, not a block scalar; it does not open
with identity ("This skill …", which the body already carries) and has no trigger phrase ("Use when", "Use it when",
"use this skill when", "when you", "Trigger", "triggers on"). The fixture's description is 327 characters of synonyms
of one branch.
