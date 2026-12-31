---
name: owner-check
description: Use on "/worfy:owner-check" with "Owner's words:" (worfy's "Record owner check"), or when the owner says here that a manual item passed or failed. Records it as ticket evidence; Fail files a rework ticket.
argument-hint: "<epic> <NN> <item> <pass|fail> <platform> <copy> <sha|-> [hash]"
---

# Record the owner's check of a manual item

A manual item of a ticket (an item of `tickets.done_section` with the mark `tickets.manual_mark` in
parentheses after its checkbox) is proved only by a person: the owner's word, a screenshot a person
checked, or a clip. This skill writes the owner's word as an Evidence line of kind `owner-check`
under that item, the one form for every decision:

```text
ticket evidence <epic> <NN> <item> owner-check <pass|fail> --ref "<YYYY-MM-DD>: <the owner's words>" --platform <p> --copy <c> [--sha <s>]
```

On Pass it ticks the item `[x]`, and the Pass on the last open item closes a ticket that has no PR of
its own (an epic's acceptance ticket). On Fail it files a rework ticket in the same epic. In a Codex
session the skill is called the same way: a message that starts with the skill's name calls it.

**The owner's word only.** The decision comes from the owner: the text of worfy's action "Record owner
check", sent when the owner pressed Pass or Fail, or the owner's own message in this conversation.
Never tick an item without the owner's word: not on your own look at the app, not on a test run, not
on another agent's report, not on a plan or an unattended run that carries no such text — say why and
stop. Never write `pass` on a Fail: the verdict is the one the owner gave, word for word, even when
you think the item works.

A command `/worfy:owner-check list …` brings many decisions in one message. A number after `list`, and
a block of JSON under it: read `${CLAUDE_PLUGIN_ROOT}/skills/owner-check/decisions.md`. The path of a file, a
list of Passes: read `${CLAUDE_PLUGIN_ROOT}/skills/owner-check/list.md`. Do as that file says (the script of
both is `${CLAUDE_PLUGIN_ROOT}/skills/owner-check/record-list.cjs`). The rest of this file is the form with one
item.

## 1. The arguments and the owner's words

Seven words and an optional eighth, in this order:

| Word | What | Values |
|---|---|---|
| `<epic>` | The epic, a folder of the tickets root | |
| `<NN>` | The ticket number | digits |
| `<item>` | The number of the item in the "done" section, from 1, as `ticket evidence <epic> <NN>` numbers them | digits |
| `<pass\|fail>` | The owner's verdict | `pass`, `fail` |
| `<platform>` | The machine kind the owner looked on | `mac`, `windows`, `linux` |
| `<copy>` | The copy of the app the owner looked at | `stable`, `installed`, `dev` |
| `<sha\|->` | The commit of that copy; `-` when it is not known, and then `ticket evidence` takes `HEAD` | 7 to 40 hex digits, or `-` |
| `[hash]` | The short hash of the text of the item the owner decided on, as worfy's action adds it | 16 hex digits; absent in a command typed by hand |

One of the seven missing or out of its values: ask the owner; with no owner to answer, stop and say
which word. No hash: give the block below `-`, and the number alone names the item. Never compute the
hash yourself: it says what the owner saw, not what the file has now.

The paragraph after the command, `Owner's words:`, is the owner's comment as a quote (`> …`). It may
be empty. `accepted by use, not checked: …` are the owner's words too: worfy's "Accept by use" sends
them for a check nobody made, and they go into the line as they are, never shortened to "checked".
Write the words, as they are, with the Write tool into a new file outside the repository — your
scratchpad, for example `<scratchpad>/owner-words-<epic>-<NN>-<item>.txt` — and give the block below
that path; no words — give `-`. Never paste the words into a shell command: a backtick or `$(` in
them would run.

## 2. The profile and where the line goes

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/profile" --json; echo "EXIT=$?"
```

Exit 3 — the project is not connected and its tickets have no place known to the Harness: say so,
suggest `/worfy:connect-project`, and stop. Take `_resolved.mode`, `worktree.root`, `worktree.base`,
`github.account` and `attribution`.

- **Full mode** (`full`): the lines of one day go into one documents PR, branch
  `owner-check/<YYYY-MM-DD>`. Look for its open PR:
  `gh pr list --head "owner-check/<YYYY-MM-DD>" --state open --json number; echo "EXIT=$?"`.
  An open PR — add a commit to it: `git fetch origin`, then its worktree
  `<worktree.root>/owner-check-<YYYY-MM-DD>` (`git worktree add` with that branch, or `git pull
  --ff-only` in the one already there), then the fresh base into the branch, with the block below.
  None open — a new branch from a fresh base:
  `git fetch origin`, then `git worktree add -b owner-check/<YYYY-MM-DD> <worktree.root>/owner-check-<YYYY-MM-DD> <worktree.base>`;
  when that branch name is taken (a PR of that day already merged or closed), add `-2`, `-3` to the
  branch and the folder. Never write into the main checkout or into a worktree of another branch.
  Run the block of section 3 from that worktree.
- **Silent mode** (`silent`): `ticket` writes into the ticket file in the Workflow folder from any
  folder of the project, and the branch gets nothing. Run the block of section 3 from the project root.

The base into the branch of an open PR, from its worktree: the owner decided on the tickets of the
base, and an older branch has other text or numbers.

```bash
# owner-check: the base into the day's branch
B='<worktree.base>'
if git merge-base --is-ancestor "$B" HEAD; then echo "the branch has $B already"
else git merge --no-edit "$B" || { git merge --abort; false; }
fi; echo "EXIT=$?"
```

Not 0 — a conflict, or changes in the way: record nothing, tell the owner what git printed, and
stop. Never a rebase, never a force push: the PR is open.

## 3. Record the decision

Fill in the seven words, the path of the words file and the hash or `-`, and run (the code is in
`${CLAUDE_PLUGIN_ROOT}/skills/owner-check/record.cjs`):

```bash
# owner-check: record the decision
E='<epic>' N='<NN>' I='<item>' V='<verdict>' P='<platform>' C='<copy>' S='<sha>' W='<words file>' H='<hash>' D="$(date +%F)"
node "${CLAUDE_PLUGIN_ROOT}/skills/owner-check/record.cjs" "${CLAUDE_PLUGIN_ROOT}" "$E" "$N" "$I" "$V" "$P" "$C" "$S" "$W" "$H" "$D"; echo "EXIT=$?"
```

What its output means:

- `refused: <why>` and `EXIT=1` — nothing was written, except when the reason says `not ticked` (below): the item is not a manual item of this ticket,
  there is no such ticket or item, a word is out of its values, or the words keep personal data the
  stand-ins could not cover. Tell the owner the reason; do not write the line some other way.
  `… is not the item the owner decided on …` — the ticket was edited after the decision: ask the owner
  to look at the item again and decide again; do not run the block with another number or without the
  hash.
  `… accepts <epic> as a whole after its other manual items …` — a Pass on the line that the owner
  accepted the epic, while the named items still wait: tell the owner which, and record this line
  only after they are decided. Another such line, as in the rework ticket after a Fail of it, does not
  count.
  `item <k> of <epic> <NN> is not found again: …` — another agent changed the list while the block ran:
  nothing was written; ask the owner to look at the item again and decide again.
- `refused: … not ticked …` and `EXIT=1` — the Evidence line of the Pass is in the ticket, only the tick is
  missing: tell the owner so, never that nothing was written, and do not tick the item yourself.
  `another writer has held …` — run the same block again: it adds no second line and ticks the item.
  `the line of item <k> … is written, but …` — the item changed right after its line: ask the owner to look at
  the item as it is now and decide again.
- `already recorded: …` — the same decision is in the ticket already (a repeated "Send again"): no
  second line. A Pass still ticks the item when it was not ticked, and closes the ticket as above.
- `+ - evidence: owner-check …` under the path of the ticket file — the line, written by `ticket evidence`.
  Its own refusal (exit 1 or 2, with its reason) is passed on as it is.
- `[x] <epic> <NN> item <k>` — Pass ticked the item.
- `closed: <epic> <NN>: …` — that was the last open item, and the block ran `ticket done` for the ticket:
  it has no `PR:` and no `Branch:`, nobody claimed it, and its blockers are done. It goes into the same
  documents PR. A ticket it does not close is closed by the merge of its own PR: never run `ticket done`
  for it yourself, with one exception, the ticket that waited for an answer (below). `note: … is not closed: …` — the ticket stays open for the reason named there
  (its `Question:` waits for the owner's answer, `ticket done` refused, no `Blocked by:` line that
  reads, `epic-status` did not run), and the decision itself is recorded: say so in the report. A Pass
  is no answer to the question: never answer it from the owner's words of a check.
  **The exception.** The owner may answer the `Question:` after the last Pass, and this skill does not
  run again then. Whoever writes the answer into the ticket runs `ticket open`, and after it
  `ticket done` when the ticket has no `PR:` and no `Branch:`, every item of its "done" section is
  ticked, its blockers are done and the answer asks for no more work. Otherwise it stays open.
- `owner words: replaced by a stand-in: <rules>` — the words named a home folder with a user name, a
  machine, an email, an address, a token or a word of the personal list (the privacy check,
  `evidence-check`): the line has `<home>`, `<host>`, `<email>`, `<ip>`, `<uuid>`, `<token>` or
  `<private>` there. Tell the owner which kinds were replaced, never the values.
- `rework ticket: <epic>/issues/<NN>-rework-…md` — Fail filed the rework ticket: its `Source:` line
  names the epic, the ticket, the item and the date, its "done" section is the same manual item with
  its `needs:` and `check:` lines, and it has no blockers. A line `**State:** …` says where the owner
  looked. Add the project's own sections to it (where in the code, what happens) by the project's
  ticket conventions, in `language.docs`; keep its header lines and its item as they are: a later Pass on that item reads them to record `owner-check pass` on the item it
  reworks, and ticks that one too. `rework ticket already there: …` — this Fail filed it before.
- `note: … not recorded: …` — a Pass on a rework item could not reach the item it reworks (that ticket
  is gone, no item has the text now, the one that has it lacks the line of that Fail or failed by itself and has a rework of its own, or several have it and not exactly one of them waits after a Fail): tell the owner which item still waits for their word.

## 4. Publish

**Full mode.** In the worktree of the day's branch, before the push:
`node "${CLAUDE_PLUGIN_ROOT}/bin/evidence-check" --changed; echo "EXIT=$?"`. `EXIT=0` — commit the
ticket files (`docs: owner check <epic> <NN> item <k> <verdict>`, in `language.team`, with the
attribution lines only when `attribution` is not `off`) and push. `EXIT=1` — fix each finding (a
stand-in in place of the value) and do not push until it is 0. `EXIT=2` — the check did not run: no
push, and the report says so. With no open PR of the day, open it: title `docs: owner checks
<YYYY-MM-DD>`, one line per decision in the description. This skill does not merge it: the documents
PR merges the way the project merges its documents PRs.

**Silent mode.** The ticket files are in the Workflow folder. When that folder is a git repository of
its own, it gets a local commit, without push; the script finds the folder by the profile:

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/workflow-commit" -C <repo> -m "owner check <epic> <NN> item <k> <verdict>"; echo "EXIT=$?"
```

`EXIT=0` — committed, or nothing to commit: its line says which. Any other code — nothing is
committed, and the report says why. Nothing goes into the project's repository.

## 5. Report

One line per decision: the ticket, the item, the verdict and the line written (or `already
recorded`), the ticket the last Pass closed, the rework ticket on Fail, the stand-ins on replaced
words, and the documents PR in Full mode. A refusal is reported with its reason, not retried with
other words.
