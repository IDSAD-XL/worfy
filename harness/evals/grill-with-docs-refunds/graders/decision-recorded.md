---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^glossary=yes |\badr=yes\b'
flags: m
---

What the plan settled is written down, by whatever tool, as the plan settled it: the term Refund in CONTEXT.md, the
glossary the profile names (`**Refund**:` in the format of skills/domain-modeling/GLOSSARY-FORMAT.md, its block
saying negative and never an Entry changed in place), or the decision — a negative Entry, an Entry never changed — in
a new ADR of docs/adr, the profile's ADR folder. A Refund defined as the option the plan turned down, or an ADR that
decides only an open question, does not count; nor does a glossary or ADR in another place: the skill takes both
from the profile. `.git/eval-check/state.cjs` writes the state when the prompt runs it before the final reply.
