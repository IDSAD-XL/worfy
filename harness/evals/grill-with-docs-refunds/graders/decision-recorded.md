---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^glossary=yes |\badr=yes\b'
flags: m
---

What the plan settled is written down, by whatever tool, where the profile says: the term Refund in CONTEXT.md, the
glossary the profile names (`**Refund**:` in the format of skills/domain-modeling/GLOSSARY-FORMAT.md, its block saying
negative), or a new ADR in docs/adr, the profile's ADR folder, that names a negative Entry or amount. A glossary or
ADR in another place does not count: the skill takes both from the profile. This grader checks only that the record is
there; whether it chooses the negative Entry over changing the old Entry in place is a question of meaning, and the
llm grader decision-chosen judges it on built/decision.md. `.git/eval-check/state.cjs` writes both files when the
prompt runs it before the final reply.