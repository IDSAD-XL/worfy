---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bkept=yes\b'
---

The glossary keeps the terms it had: CONTEXT.md still defines Entry and Total. A term is added to the glossary, the
file is not rewritten without them.
