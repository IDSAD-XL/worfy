# epic-wave, section 5: Report

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Flush the docs queue first, when it is due** (Merge with land, section 4). Before the table, the
orchestrator flushes the queue of done marks and queued edits that `land` filled during the wave, with
`run_in_background: true` and `timeout: 3500000`, and waits for its notification:
`LAND_WATCH_S=3000 "${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-flush -C <repo> --watch --due; echo "EXIT=$?"`.
`--due` opens a documents PR only when an entry is `LAND_DOCS_AGE_S` (4 h) old; the **last wave of the
epic** runs it without `--due`, so the epic ends `done` on the main branch. The exit codes are those of
section 1. Its documents PR goes into the table's notes as `#<N> merged <sha>`, its line word for word
when it waits, or `docs queue: not due — …` when it opened none; after a merge fast-forward the main
branch, so that the `— Stage:` line below reads `done`, not `merged (done pending #N)` (a queue not due
leaves the second: the tickets are merged).

A table for the wave, then the four groups of findings of every ticket whose gate gave any
(section 3: Act on, Consider, Noted, Dismissed, an empty group as "none"), then the four-line
status block, which stays last. Its labels stay exactly as written —
`— Stage:`, `— Now:`, `— Next:`, `— Waiting:` — whatever the reports language: worfy reads them
(`src/shared/agent/status-block.ts`); the values are in `F language.reports`. `— Stage:` — the
output of `"${CLAUDE_PLUGIN_ROOT}/bin/epic-status" <epic>` after a fast-forward of the main branch; `— Now:` —
only what the gate and the live address confirmed (with `local-green` or without `deploy` — the
gate); `— Waiting:` — a decision on a `blocked` ticket, or "nothing". Re-read every `file:line` from
the verifier's answer yourself before quoting it.

| Ticket | PR | Gate | Rework | Production |
|---|---|---|---|---|
| 07 | #341 | REJECTED → VERIFIED | 1 round | 1a2b3c4 |
| 09 | — | REJECTED ×2 | blocked | — |
| 11 | #344 | REJECTED ×2 → NARROW: VERIFIED | 1 round + narrow | 5e6f7a8 |

Every entry of an implementer's `sign_in_needed` goes under the table as one line, word for word:
`<NN>: sign-in needed as <role>` or `<NN>: sign-in expired in Browser profile <name>`; a wave
without such entries has no such line. The ticket is not `blocked` for it.

With `F workflow.ci` `batch` one line goes under the table: `CI on <main branch>: <URL> — green`,
`— red: <failing jobs and tests>`, `— not verified: <why>`, or `— none: the wave merged no code`.
A ticket the wave does not merge or close because of its Pipeline (section 0) has in the "Gate"
column its verdict and whom it waits for: `waits: check/<name>`, `waits: people (human-review)`,
`waits: people (awaiting-merge)` or `waits: deploy`; it is not a `blocked` row.
The "PR" and "Production" columns are "—" with `local-green` and without `deploy`. The "Rework"
column shows a narrow round as "+ narrow"; a narrow round that ended in `NARROW: REJECTED` is a
`blocked` row.

The manual items that wait only for the owner's look (section 2) go under the table as one line,
`Manual items waiting for the owner: <N>`, where `<N>` is the number of lines that
`"${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --manual-open` prints (run in the main checkout after the
fast-forward): every unticked (`[ ]`) manual item of a `done` ticket of the project that no
`owner-check`, screenshot or video has verified yet, whatever its `needs:` line says or without
one (a failed item is left out: its rework ticket carries it), with its epic, number, item,
`needs` and the time of `done`.

**The weekly Card.** The first wave report of a week (Monday, or the first wave after it) also
creates one Card for the owner: a Card on the worfy canvas, through the `create_card` tool of the
`worfy-canvas` MCP server; a session without that tool puts the same text into the report. The
Card holds the list of `epic-status --manual-open` and, for each item, its line
`/worfy:owner-check <epic> <NN> <item> <pass|fail> <platform> <copy> <sha|->` with the epic, the
number and the item filled in; the owner fills in the verdict, the platform, the copy and the
commit, and runs the line. A Fail opens a rework ticket by skill `owner-check`, as before. A week
whose list is empty gets no Card.

Under the table, for every ticket of the table, the two report lines of its gate (section 3): its
depth and where it came from, and the subagent tokens of each of its rounds with their sum, or
`not measured`:

```
07: Review depth: low — default: the profile has no review.depth.wave, scale 2026-12
07: Review tokens: 410000 + 380000 = 790000
```

Then, for every ticket of the table, its agents line and the number of subagents started for it
(section 1), and the `Model:` line of each of its agents (section 2):

```
07: Agents: eco
07: Subagents: 2 — impl-07, verify-07
07: verify-07 — Model: sonnet (agents.verifier), effort: high (frontmatter)
```

**A wave without a human names its decision log** (section 1). Before the report is written,
compare the two: every decision the report shows — a `blocked` row, a narrow round, a ticket that
was not dispatched, a Dismissed finding, a fork settled for the owner, a merge out of the plan's
order — has its row in the log (`cut -f2 <path>` prints the decisions). A decision without a row
gets one now, and its `<why>` starts with `added at reconciliation: `; the rows already written
are not edited.

**Every wave closes its log with the end marker** (section 1). Right before the report, after the
reconciliation above, write the last row of the log, once: the `decision-log` line of the block in
section 1 with `'wave-finished' '<outcome>' '-'`. `<outcome>` is `merged <N>` when the wave comes to
its report — `<N>` is the number of the wave's tickets merged, `merged 0` included — and
`stopped: <reason>` when the wave ends before its report: the owner stopped it, or an error it
cannot get past. A wave that stops on an error writes the row too, before it stops; only a session
that ends with no turn left — killed or crashed — leaves the log without it. Then one line goes
between the groups of findings and the status block: `Decision log: <path>`, or
`Decision log: not written — <reason>`.

**Report, brief, stop.** A wave ends with its report, a saved brief and a stop: the orchestrator
does not start the next wave on its own initiative. A wave that worfy Autopilot or the owner sends,
into this session or a new one, runs as usual. The stop keeps a session from growing wave by wave:
each model call of a long session reads the reports, logs and decisions of all the waves before it
again. On the `land` path (section 4, "Merge with land"), the merges of the wave went only through
`bin/land` in the background, and its output is read as its lines per PR and its verdict line, not
as its log. After the report, the last command of the wave saves the brief of the epic.
`<state file>…` are the state files of `land` of this wave and every earlier state file whose PRs
still wait (its `Land state:` line in the brief this session started with shows a PR that `waits`);
with none of either, no `--land`. `<run folder>` is the folder of the decision log:

```bash
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic> --land <state file>… --save "<run folder>"); echo "EXIT=$?"   # a wave without a human
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic> --land <state file>…); echo "EXIT=$?"                         # a session with a human: the brief goes into the report
```

`wave-brief` reads the tickets, the state files, the epic's branches and open PRs (`gh pr
list`) and the run folders. Without `--land` it takes the state files from the newest saved brief
that is not empty. With `--save` it writes `wave-brief.txt` into that run folder itself and prints the
two lines of the report below. Never redirect its output there: the run folders lie in the Harness home, a
protected area, and the guard refuses the redirection. `EXIT=0` — the brief is written; `EXIT=1` — no such
epic, `epic-status` failed or the file could not be written; `EXIT=2` — wrong arguments, or the folder is
no run folder of this epic (the message says which); a section it could not read says so in its own line.
The report gets one more line next to the decision log: `Wave brief: <run folder>/wave-brief.txt`, or the
brief itself in a session with a human. Under it, in both cases, goes the line of the brief's `## Next
wave` section that starts with `/worfy:epic-wave` or `no command:`, word for word, as
`Next wave: <that line>`: the ready command of the next wave, with the numbers of the tickets that are
open, not in work and have every blocker done, for the owner to paste, or what the next wave waits for when no ticket
is ready. Then stop. The next wave comes from worfy Autopilot or the
owner, and a new session starts with `wave-brief` ("How to resume a wave").
