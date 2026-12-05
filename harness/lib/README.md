# harness/lib

Modules and data that several scripts of `bin/` share. A script reaches them as `../lib/<file>`, as in
the plugin, where `lib/` lies next to `bin/` and `hooks/`.

- `pipeline.cjs` — the rules of a project's Pipeline, read by `bin/profile` and written by `bin/profile-set`.
- `draft-schema.cjs` — the checker of `profiles/draft.schema.json`: `bin/project-connect` checks a whole draft
  with it, `bin/profile-set` one field of a profile, so both accept the same values.
- `profile-rules.cjs` — the rules `bin/profile` reads `workflow.merge_gate`, `workflow.e2e_lock`, `workflow.ci`,
  `workflow.ci_batch_run`, `workflow.ci_check`, `cross_machine_gate` and `verification` by; `bin/profile-set` checks
  the profile a write leaves with them, so it never writes one `bin/profile` calls broken.
- `verification-paths.cjs` — the verification paths, the files that judge work: the defaults of every project, the
  globs of `verification.paths` that only add to them, and whether a path is one (`\` read as `/`, letter case
  ignored on Windows and macOS); `bin/profile` prints the whole list; the guard hook and `bin/land` are to read it here, never from a copy.
- `ticket-trail.cjs` — the trail of a ticket: the ticket of a branch by `tickets.branch`, its file by `tickets.path` and
  the paths in backticks of its section `tickets.trail_section`, read at a ref of the base branch (`git show`), never from
  the working tree; `bin/land` checks a PR's verification paths with it, and the guard hook is to read the trail the same way. It also
  names the commit of the base branch that put an entry into a trail, by which `bin/land` finds the PR of the entry.
- `tickets-place.cjs` — by the profile, where the tickets are (`tickets.root` inside the repository, or the folder outside
  git: Silent mode, a root outside it) and the base branch (`worktree.base`, else origin/HEAD) the trail is read at:
  `bin/land` and the guard hook take both from here.
- `protected-areas.cjs` — the protected areas of the guard hook: the hard-deny areas of worfy's approval policy (the
  secrets and settings of the home folder, `%APPDATA%`, worfy's data folder, the Harness home) by the same ids, the places
  inside them that stay open (the memory and plans of Claude Code, the Cards folders, the Session's TMPDIR), the
  `.git/hooks/` and `.git/config` check and the programs of the os-settings rule; `hooks/guard.mjs` stops a write
  there in any permission mode (a refusal in a Session no person is at and on Codex, `ask` in a manual Claude Code
  Session), and `test/contract/guard-policy-parity.test.ts` of the worfy repository holds the list
  to the policy's.
- `workflow-move.cjs` — the move of a project's workflow files between Full mode and Silent mode: the paths that
  move, the checks before it (clean trees, open PRs of the tickets' branches, Full mode for several repositories), the
  copy and the commit on each side, the rollback, and the marker of a move under way that the next move reads to
  roll back a killed one; `bin/profile-set --move` runs it and writes `mode` and `workflow.folder` after it.
- `old-words.cjs` — the old Russian placeholders of profile values and headings of `rules.md`, which
  `bin/profile` prints and `hooks/session-start.mjs` mixes in with their English forms for one release.
- `code-fence.cjs` — the code blocks of a ticket file: `bin/ticket`, the writer of the header, and
  `bin/epic-status`, its reader, skip the same lines as code (`bin/TICKETS.md`, "Header").
- `verdict.cjs` — the verdict of a reviewer's answer: the first line that starts with `VERIFIED` or `REJECTED` (also
  after `NARROW:`, a heading mark, emphasis or a backtick; never inside a fenced code block), the lead-in above it
  and the markup dropped, no verdict without such a line. `bin/verdict` prints an answer by it;
  the worfy app keeps a copy (`src/shared/workflow/verdict.mjs`) held to it by the shared fixtures
  `bin/tests/fixtures/verdict/cases.json`.
- `evidence.cjs` — the Evidence lines of a ticket's "done" section, their grammar and the state of an item, read and written by `bin/ticket` (`bin/TICKETS.md`, "Evidence").
- `privacy.cjs` — the privacy rules (home folder paths with a user name, host names, Tailscale addresses,
  UUIDs, email addresses, tokens, the personal deny list) and the masking of what they find:
  `bin/evidence-check` runs them over what a branch adds; the API is in the header of the file.
- `workflow-traces.cjs` — what a trace of the workflow is (an epic name, `<epic>/<NN>`, a ticket or ADR number, the
  Workflow folder, `.scratch`, `HANDOFF`) and the Claude attribution lines: `bin/silent-check` applies them in
  Silent mode or with `attribution: off`, `bin/review-draft-lint` to every review draft; the API is in the header of the file.
- `gate-failures/` — the subcommands of `bin/gate-failures`, one module per subcommand (`<name>.mjs`, which
  exports `run(argv, io)` and a one-line `summary`): `bin/gate-failures` finds them by name, so a new
  subcommand is a new file here. The format of the failure records, their scrubbing and their files are
  in `hooks/gate-failures.mjs`, next to the gate that writes them.
- `e2e-lock.cjs` — the e2e lock of the profile (`workflow.e2e_lock`, a directory made by mkdir, with its
  holder.json, heartbeat and takeover of a dead holder), the check of a locked screen before e2e tests and the
  release of the locks on a signal: `bin/wave-gate` and `gate-failures/rerun.mjs` take them from here.
- `qmd-common.cjs` — what `bin/qmd-mcp`, `bin/qmd-refresh`, `bin/qmd-sync-main` and `bin/qmd-collections`
  share: the folders of qmd, the node qmd runs on, which qmd to start, the lock of an index update and the
  update itself. `node qmd-common.cjs --update-job` is that update as a background process.
- `input-words.json` — words of the languages people write tickets and texts in, other than English. This
  is data about the input of projects, not a protocol of the Harness: the Harness itself writes and
  prints only English words, and these lists let its scripts read what people wrote in their own
  language. Each key is one list:
  - `statusDone`, `statusBlocked` — words of an old ticket header that `bin/ticket migrate` reads as
    the Status `done` and `blocked`;
  - `blockedByNone` — words that mean "no blockers" in a `Blocked by` line (`bin/epic-status`);
  - `blockedByAnd` — the word "and" between two ticket numbers in a `Blocked by` line (`bin/epic-status`);
  - `ticketWord` — the word "ticket", followed by any ending of the word and a number, that
    `bin/silent-check` finds as a ticket number in a Silent project;
  - `ticketWho`, `ticketWhoOwner` — the key `Who` of a ticket header and the word `owner` at the start of its
    value: a ticket the owner does (an acceptance) is not a ticket with code (`bin/TICKETS.md`, **Ticket with
    code**; `bin/land --epic-story`);
  - `codeStoryLabels` — not a list but a map: for each language code, the English label of a Code story
    (a field, a frame title, a section title, `not recorded`; `bin/TICKETS.md`, section **Code story**)
    and the word a story in that language writes instead. `bin/story-check` reads a story whose
    `Language:` is one of these codes with the words of that code, any other story with the English
    labels. A label is matched as written, so it is one word, not a list of spellings.

  A word is matched as a whole word, as written: list each spelling (capital letter, ending) that should
  count. Adding a language is a change of this file only. The words are the only text in another
  language that the scripts of `bin/` and `hooks/` read, apart from the one-release shims marked
  `shortcut: accepts the old Russian token`.
