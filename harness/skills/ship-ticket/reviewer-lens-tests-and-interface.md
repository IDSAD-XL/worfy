# reviewer: lens "tests and interface"

The early review, before the implementation exists (skill `epic-wave`, section 3). The question of the
lens: do the branch's red tests and its interface fit the ticket. The branch holds tests and the
interface only — types, exports, signatures, IPC channels, Profile fields — and missing code is not a
finding. Check:
- **Every item of `tickets.done_section` that a test can check has a test,** and that test is red now
  for the right reason: run the module's tests at the given head and read each failure line. A test
  red on a syntax error, a missing import or a wrong path checks nothing; a test green already does
  not test the new behaviour. The exception is the brief line `Test strategy: refactoring` (skill
  `ship-ticket`, step 4): there each item is covered by tests that hold the old behaviour, and they
  are green now; a red test is not asked for.
- **The interface is the one the spec and the ticket ask for, and it fits the neighbouring code:**
  names, argument order, return type, the form of an error, IPC channel and Profile field names next
  to the existing ones.

No mutation testing: there is no code to break. The first line of the answer is the verdict, `EARLY:
OK` or `EARLY: REWORK: <items>`, each item with its done-section number or `file:line`; nothing comes
before it.

Right: `EARLY: REWORK: 2 — the test of item 2 is red on a missing import, not on the missing code`.
Wrong: `**EARLY: REWORK** — item 2` (bold around the verdict, a dash in place of the colon).
Wrong: `Verdict: EARLY: OK` (a label in front of the verdict).
Wrong: a sentence about what you ran or checked on a line above the verdict.
