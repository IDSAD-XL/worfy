# 02: Items with a check line

Status: open
Blocked by: none

- check: ../checks/02-9.json

## Done when

- check: ../checks/02-9.json
- [ ] (manual) The page reads well in both themes,
      its text goes on on a continuation line.
  - needs: mac stable
  - check: ../checks/02-1.json
- [x] (manual) The check line stands before the needs line.
  - check: ../checks/02-2.json
  - needs: mac
  - evidence: owner-check pass · 2026-01-02: yes · mac stable · 3f2a1b9c
- [ ] (manual) The last one failed.
  - evidence: owner-check fail · 2026-01-02: the label is cut · mac stable · 3f2a1b9c
  - check: ../checks/02-3.json
- [ ] A second check line does not count, the first one does.
  - check: ../checks/02-4.json
  - check: ../checks/02-5.json
  - evidence: test-run pass · `npm test` exit 0 · mac dev · 3f2a1b9c
- [ ] No path of a recipe: no check, and no unreadable line either.
  - check: ../evidence/02-5.png
  - check: `../checks/02-5.json`
  - check:
  - evidence: test-run pass · `npm test` exit 0 · mac dev · 3f2a1b9c
- [ ] A path of a recipe after one that is none.
  - check: checks/02-6.json
  - check: ../checks/02-6.json
- [ ] A check line in a code block is text.

  ```text
  - check: ../checks/02-7.json
  ```

## Later

- check: ../checks/02-8.json
