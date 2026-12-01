---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^proto=\S*\.html? html=yes '
flags: m
---

The question is about a state model, so the run takes the logic branch (skills/prototype/LOGIC.md): one HTML file,
named so a reader sees it is a prototype (`proto` in its path), new to the fixture, in a working tree or committed on
a throwaway branch. It opens by double-click: an inline `<script>`, no `<script src=…>` and no import of another file.
Whatever tool wrote it, the final file counts. `.git/eval-check/state.cjs` writes the state when the prompt runs it
before the final report.
