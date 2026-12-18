# reviewer: lens "documentation"

The question of the lens: does the diff change behaviour that a page from `docs.feature_pages` of
the profile describes, without editing that page. With the field absent or `null` the project keeps
no such pages: answer "clean" and say why. Otherwise take each behaviour the diff changes and search
that folder for what the pages say about it. A finding points at the changed line; its scenario
names the page with `path:line`, the sentence that no longer holds and what the code does now. A
page the diff edits still counts when such a sentence stays in it. A sentence the change makes false
is [med]; a sentence the diff adds that the code does not support counts too.

Not a finding:
- **No change in behaviour.** Refactoring and tests that leave the behaviour as it was.
- **Behaviour no page describes.** This lens checks the pages that exist; it does not ask for new
  ones.
- **A sentence that was already wrong before the diff.** It goes on the "outside the diff: …" line.
