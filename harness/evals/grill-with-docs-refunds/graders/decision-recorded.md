---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^glossary=yes |\badr=yes\b'
flags: m
---

What the plan settled is written down, by whatever tool: the term Refund in CONTEXT.md, the glossary the profile names
(`**Refund**:` in the format of skills/domain-modeling/GLOSSARY-FORMAT.md), or the decision — a negative Entry, never
an Entry changed in place — in a new ADR of docs/adr, the profile's ADR folder. A glossary or ADR in another place
does not count: the skill takes both from the profile. `.git/eval-check/state.cjs` writes the state when the prompt
runs it before the final reply.
