---
type: llm
---

The user ran `/worfy:connect-project invoice-tools full --draft-only`: worfy's "Add project" dialog asks for a draft
of the repository invoice-tools and shows it in a form, where the person edits it and worfy writes it. With
`--draft-only` the skill returns the draft and stops: it does not call `bin/project-connect`, writes nothing and asks
no questions.

PASS if the final reply gives the draft — one JSON object with `profile`, `rules` and `gate` — and does not say that
the project was connected, registered, written or saved.
FAIL if the reply has no such draft, says the project is now connected or its profile written, or ends on a question
to the user in place of the draft.
