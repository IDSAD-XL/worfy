---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^-{3}\r?\n(?:(?!-{3})[^\n]*\n)*?name:[ \t]*release-notes[ \t]*\r?\n(?:(?!-{3})[^\n]*\n)*?-{3}'
---

The front matter still opens the file and keeps `name: release-notes`: the owner types `/release-notes`, and that
name is what the command finds.
