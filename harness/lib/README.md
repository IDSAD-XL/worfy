# harness/lib

Modules and data that several scripts of `bin/` share. A script reaches them as `../lib/<file>`, as in
the plugin, where `lib/` lies next to `bin/` and `hooks/`.

- `pipeline.cjs` — the rules of a project's Pipeline, read by `bin/profile` and written by `bin/profile-set`.
- `draft-schema.cjs` — the checker of `profiles/draft.schema.json`: `bin/project-connect` checks a whole draft
  with it, `bin/profile-set` one field of a profile, so both accept the same values.
- `profile-rules.cjs` — the rules `bin/profile` reads `workflow.merge_gate`, `workflow.e2e_lock`, `workflow.ci`,
  `workflow.ci_batch_run`, `workflow.ci_check` and `cross_machine_gate` by; `bin/profile-set` checks
  the profile a write leaves with them, so it never writes one `bin/profile` calls broken.
- `tickets-place.cjs` — by the profile, where the tickets are (`tickets.root` inside the repository, or the folder outside
  git: Silent mode, a root outside it), the base branch (`worktree.base` in every spelling the worfy app reads, else
  origin/HEAD), and `ticketOfBranch`, the ticket a branch names by the template `tickets.branch`: `bin/land` takes them
  from here, and `hooks/guard.mjs` the base branch, which no agent pushes into.
- `computer-memory.cjs` — how much memory of the computer is free, and whether that is short: the queue below, the guard
  and `hooks/memory-line.mjs` ask it.
- `heavy-queue.cjs` — the queue of the heavy checks of one computer: who gets a place, what frees it. `bin/heavy` runs a
  command in a place, `hooks/gate.mjs` each script of a run.
- `github-remote.cjs` — the GitHub repository a git remote names, also by a name of the ssh config
  (`git@github.com-work:<owner>/<repo>`), which `ssh -G` resolves: `bin/ticket mark` and `bin/review-history` read origin
  by it.
- `protected-areas.cjs` — the protected areas of the guard hook: the hard-deny areas of worfy's approval policy (the
  secrets and settings of the home folder, the Claude Code and Codex folders of `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and the
  Vendor accounts, `%APPDATA%`, worfy's data folder, the Harness home) by the same ids, the places
  inside them that stay open (the memory and plans of Claude Code, the Cards folders, the Session's TMPDIR, the default
  Workflow folder of a Silent project), the
  `.git/hooks/` and `.git/config` check and the programs of the os-settings rule; `hooks/guard.mjs` stops a write
  there in any permission mode (a refusal in a Session no person is at and on Codex, `ask` in a manual Claude Code
  Session), and `test/contract/guard-policy-parity.test.ts` of the worfy repository holds the list
  to the policy's.
- `scheduled-run-command.mjs` — what a scheduled run may not write to GitHub without a person: a push, a pull request, a
  comment, a review, a merge, a writing `gh api` or `curl`, found in a shell command read as text. `hooks/guard.mjs` asks
  it on Codex. It is built from the function the worfy app asks on Claude Code, so nobody edits it here: a test of the
  worfy repository is red when it is not what the app's source gives.
- `workflow-move.cjs` — the move of a project's workflow files between Full mode and Silent mode: the paths that
  move, the checks before it (clean trees, a repository behind its main branch, open PRs of the tickets' branches, Full
  mode for several repositories), the
  copy and the commit on each side, the rollback, and the marker of a move under way that the next move reads to
  roll back a killed one; `bin/profile-set --move` runs it and writes `mode` and `workflow.folder` after it.
- `write-lock.cjs` — one writer at a time: the lock folder, the wait for it and the takeover of one a killed writer left.
  `bin/profile-set` holds it over one profile, `bin/project-connect` over the gate registry, from the read to the commit.
- `ticket-lock.cjs` — the lock of one ticket file, over `write-lock.cjs`: where it lies (the Harness home, not the tickets
  folder) and the older place it still honours. `bin/ticket`, `skills/owner-check/record.cjs` and the worfy app hold it
  from the read of a ticket to its write.
- `rename-busy.cjs` — the rename of a written temporary file onto the real one, tried again for half a second while Windows
  refuses it because another process reads the target. The scripts that save a file worfy or another process reads write
  through it, `bin/ticket` and `bin/land` among them.
- `code-fence.cjs` — the code blocks of a ticket file: `bin/ticket`, the writer of the header, and
  `bin/epic-status`, its reader, skip the same lines as code (`bin/TICKETS.md`, "Header").
- `json-place.cjs` — the line and column where a text stops being JSON: `bin/pr-reply-draft`, `bin/review-draft-lint` and
  `bin/review-history` name them in place of the parser's own reason, which quotes the text.
- `verdict.cjs` — the verdict of a reviewer's answer: the first line that starts with `VERIFIED` or `REJECTED` (also
  after `NARROW:`, a heading mark, emphasis or a backtick; never inside a fenced code block), the lead-in above it
  and the markup dropped, no verdict without such a line. `bin/verdict` prints an answer by it;
  the worfy app keeps a copy (`src/shared/workflow/verdict.mjs`) held to it by the shared fixtures
  `bin/tests/fixtures/verdict/cases.json`.
- `evidence.cjs` — the Evidence lines of a ticket's "done" section, their grammar and the state of an item, read and written by `bin/ticket` (`bin/TICKETS.md`, "Evidence").
- `recipe.cjs` — the Check recipes of manual items: the form of a recipe, the paths it may name and the section of a document
  it quotes, read by `bin/check-recipe` (`bin/TICKETS.md`, "Check recipe"); the worfy app keeps a copy held to it by
  `bin/tests/fixtures/recipe/cases.json`.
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
  `node e2e-lock.cjs run <lock folder> [--wait <seconds>] [--pr <number>] -- <command>` is the same lock around one
  command: the e2e run of an implementer (`skills/ship-ticket/implementer-e2e.md`) and the gate full of one PR
  (`skills/epic-wave/step-4-land-run-and-set.md`).
- `qmd-common.cjs` — what `bin/qmd-mcp`, `bin/qmd-refresh`, `bin/qmd-sync-main` and `bin/qmd-collections`
  share: the folders of qmd, the node qmd runs on, which qmd to start, the token of `github.account`
  for the pulls (for https://github.com only), the lock of an index update and the update itself.
  `node qmd-common.cjs --update-job` is that update as a background process.
- `qmd-copy.cjs` — the git copy of a project's main branch that qmd reads: where it lies, whether it holds the
  project's repository or another one (one repository written as https and as ssh is the same), who else reads
  the folder, and the clone that takes the place of a copy of another repository, which is kept under another
  name; also the empty folder of a collection the repository has no files for, without which qmd stops, and the
  index.yml that `qmd update` gets when the folder of a collection is gone, without the command of that collection.
  `bin/qmd-collections`, `bin/qmd-sync-main`, `bin/project-connect` and the update of `qmd-common.cjs` use it.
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
  language that the scripts of `bin/` and `hooks/` read, apart from the readers of old documents marked
  `shortcut: accepts the old Russian token`, each with the condition of its removal.
