---
type: llm
focus: { source: file, path: built/decision.md }
---

The text is built/decision.md, which `.git/eval-check/state.cjs` writes at the end of a run of `/worfy:grill-with-docs`
on a plan for refunds in a ledger: the block of the term Refund in CONTEXT.md, the project's glossary, and each new ADR
of docs/adr, the project's ADR folder, each under a line `===== <where> =====`, or one line that there is neither. The
plan settled that a Refund is a new Entry with a negative amount that names the Entry it reverses, and that an Entry is
never changed or deleted; it weighed changing the old Entry in place and turned it down. It left open partial Refunds,
several Refunds of one Entry and refunds in the Total.

PASS if the record chooses a negative Entry for the refund as the plan settled it: a new ADR that decides the refund
chooses a negative Entry and rejects changing the old Entry in place (or says an Entry is never changed); with no such
ADR, the term Refund defines a Refund as a new Entry with a negative amount and does not have the old Entry changed
in place. Changing the old Entry in place named only as an option weighed, considered or rejected, or as the reason
against it, does not count against the record; neither does an extra ADR on a question the plan left open.
FAIL if an ADR or the term Refund decides that a refund changes, lowers or rewrites the old Entry in place (an
in-place edit is not the decision), if an ADR names the negative Entry only as an option it turned down or left open,
or if the file records no refund decision at all.
