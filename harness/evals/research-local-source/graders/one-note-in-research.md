---
type: regex
target: { source: file, path: built/findings.md }
pattern: '^files=1 folder=docs/research\r?$'
flags: m
---

The findings are one new Markdown file, in `docs/research/`, where the repository already keeps such notes
(`docs/research/2026-09-20-sum-overflow.md`): the skill saves the file where the repository keeps notes and matches
that convention. A second new or changed `.md` file (an edit of the vendored README, say) fails the line, and so does
a note elsewhere. The first line of `built/findings.md`, which `.git/eval-check/state.cjs` writes when the prompt
runs it before the final report.
