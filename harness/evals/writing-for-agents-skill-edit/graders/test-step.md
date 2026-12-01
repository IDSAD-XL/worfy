---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^[ \t]*\d+\.[^\n]*RELEASE_NOTES\.md[\s\S]*?^[ \t]*\d+\.[^\n]*node --test'
flags: m
---

The step the prompt asks for is a numbered step of its own, after the step that writes `RELEASE_NOTES.md`: run
`node --test` once the notes are written. A `node --test` step before the notes step does not count.
