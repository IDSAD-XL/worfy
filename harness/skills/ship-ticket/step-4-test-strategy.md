# ship-ticket, step 4: the test first, by the kind of change

The kind of change decides what the test step proves. A kind the ticket names itself wins; otherwise
choose it by the ticket. A change of several kinds goes by the strictest of its parts, the first of
them in this list. Name the kind in your report in one line, `test strategy: <kind>`; an implementer
agent puts it into the field `test_strategy` of its JSON report.
- `red-first` — a reproducible bug, a new contract, a changed business rule: make sure the test is
  red for the right reason, and only then fix; after the fix it is green.
- `refactoring` — first the green tests that hold the old behaviour, written where they are missing;
  after the change they are still green.
- `view` — markup and styles: a visual check (the implementer's screenshots or the reviewer's UI
  checks), plus a test of the behaviour when the behaviour changes too.
- `dependency` — an update of a dependency: the existing tests and a check of compatibility (build,
  typecheck).
- `document` — each claim of the document checked against the code.
- `prototype` — the question the prototype answers, written down before it.
