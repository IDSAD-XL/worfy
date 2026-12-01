---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^[ \t]*\d+\.[^\n]*node --test'
flags: m
---

The step the prompt asks for is a numbered step of its own: run `node --test` after the notes are written.
