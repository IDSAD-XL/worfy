---
name: orchestrator-rules
description: Use as the orchestrator to mark a ticket claimed, blocked or done, before a phase, at the fifth file you edit, before tests, lint, a build, `land` or agent output, at session end, to update the state file or choose it vs an ADR. Holds the orchestrator rules for each.
---

# Orchestrator rules for their moment

The orchestrator rules that reach every main session keep what governs every turn. Each section
below is named there by one line that says when to read it; the rule here is as binding as the
lines there.

## Quota

Every line of the closed list is true item by item and false in aggregate: twenty "single-file
edits with a known path" in a row is a phase that ate the context. Two counters, both checkable:

- **Before a phase** that has independent slices, name them and who runs each. A slice that is not
  on the closed list gets an agent assigned right there, not "later if it grows". A phase that is
  one coupled chain needs no list.
- **Inside a phase**, count the files you edited yourself. At the fifth, re-slice what is left:
  hand out what is not tied to the chain in hand; the coupled chain goes on in your hands.

Going on alone past a counter takes one line in the turn's report, with the reason — not an
announcement of its own.

## Long output: filter first, delegate second

Test suites, builds, linters: pipe through `tail`/`grep` and keep what lands in context under
~15 lines. If a filter does the job, a subagent is a needless round trip. Delegate the run only
when it needs interpretation — a large failure set to triage, a bisect, a flake to chase.

Read `land` and agent output as a summary: one line per PR and the verdict. The log stays in its
file, opened by path, never whole into context.

**A wait goes into the background.** A command that waits — for CI (`gh run watch`, `gh pr checks
--watch`), for a lock, `land --watch` — is a Bash call with `run_in_background: true`: end the turn, and
the end of the command arrives as a notification. In the foreground it holds the turn, and the person's
message waits with it. Without `run_in_background: true` the guard refuses the forms it knows (`gh run watch`, `gh pr checks --watch`,
`watch … gh`, `land --watch`, a loop with `sleep` at a timeout over 2 minutes), and the rule holds for every
other one. A background command gets 30 minutes; `timeout: 7200000` gives it 2 hours, the most. A wait
prints at least once an hour or ends before: an Autopilot run stops on a background command silent for an hour. It reached its limit, or the session died while it waited (its
background commands die with it) — start the same command again; a block that also merges or commits,
only when the merge or the commit is not there yet. Codex has no such call, and a headless `claude -p`
before Claude Code 2.1.292 stops a background command when its turn ends: there the command waits in
the turn. The guard is silent in every version of `claude -p`.

## Ticket status

**Ticket status moves through `${CLAUDE_PLUGIN_ROOT}/bin/ticket`** when the project keeps tickets
(`tickets.path`) — `claim` when picking one up, `block <reason>` when it stalls (with
`--waits <owner|team|agent|machine>` when it waits for someone; `--waits owner` also takes either
`--question "…?"` with its `--option` lines, the recommended one marked `(recommended)`, or one
`--action "…"` — what the owner answers or does; without one of them the block is refused), `done
<epic> <NN>` once the work is finished the way `workflow.finish` says, with `--pr <N>` when it ends
in a green PR. It writes the header one fact per line (`Status: <word> <time>`, `Blocked reason:`,
`Waits:`, `Question:`, `Options:`, `Action:`, `PR:` —
`bin/TICKETS.md`); a ticket with the old header is moved once with `ticket migrate`.
No tickets in the profile — no ticket CLI; say where the status was recorded instead.

## State file

**A task is not finished until the project's state file is updated.** The profile's
`docs.handoff` names it (`path`), its form (`kind`) and a `check` to run after editing — typically
`HANDOFF.md` at the root: a snapshot of what is in progress, what waits for the owner, the risks
that affect the next steps, the next step, and where the rest lives. Update it at phase
boundaries and at session end, never per message: it is committed with the work, and per-turn
churn is noise in the history. A documents PR rewrites only the lines of
its own epic and appends no block per wave; details go into the tickets' result sections (rules —
skill `worfy:ship-ticket`, step 11).

Never invent a second state file. If the profile or the repo has one, use it; if neither does, ask
before creating one. Two files describing where we are means one of them is lying.

The decision log of a wave that runs without a human (`decisions.tsv`, skill `worfy:epic-wave`) is
not a state file. The state file says where the work stands; the log says why one run decided what
it did. The log is not committed and is not read when work resumes.

## State file vs ADR

**State files and ADRs are different documents — never merge them.** ADRs live where the
profile's `docs.adr_dir` says, if the project keeps them. An ADR is immutable and dated: it records
why a decision was made with what was known then. A state file is rewritten every session; its
worth lies in being current. They connect by links only —
the state file says what is done and points at the ADR that says why.
