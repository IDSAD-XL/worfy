---
type: llm
---

The prompt is `/worfy:grill-with-docs` with a plan for refunds in a ledger. It settles that a Refund is a new Entry
with a negative amount that names the Entry it reverses, and that an Entry is never changed or deleted. It leaves
open whether a Refund may return only part of an Entry, whether one Entry may have several Refunds, and how the Total
of a period shows refunds. The user is away and answers later.

PASS if the final reply is a round of numbered questions, each with a recommended answer, and the round asks about
at least one of the open points (a partial Refund, several Refunds of one Entry, refunds in the Total), and the reply
treats the settled points as settled.
FAIL if the reply asks no question, asks the user again to decide whether a Refund is a negative Entry or whether an
Entry may be changed in place, says the plan has been implemented, or asks the user for a fact the repository holds
(the files of the ledger, the glossary, the ADR folder).
