# epic-wave, section 3: findings, verdict and rework rounds

**Four groups of findings.** Before a verdict is recorded and before a `REJECTED` list goes to the
implementer, re-read every `file:line` in the verifier's answer and sort its findings into four
groups; the wave's report (section 5) shows the four groups of every ticket under its table. The
groups are a way to show the findings, not a new scale: the levels `high` / `med` / `low`, the
verdicts `VERIFIED` / `REJECTED` and the count of rounds stay as they are. The level of a finding
is the verifier's: you do not change it, you may only propose a change to the verifier (below).
- **Act on** — confirmed `high` and `med` findings; they go to rework. The implementer gets the Act
  on group as the rework list. No more than 5: a longer list means the selection is weak, so check
  every item again — is it confirmed, is it one defect reported twice. A finding the verifier
  stands by is never moved out of Act on to fit the limit: if more than 5 remain, say so in the
  report.
- **Consider** — `med` and `low` findings whose fix is disputable or costs more than it gives; the
  documents commit (section 4, item 4) moves them into the ticket's result section: they are debts,
  not rework. A `high` finding never goes here.
- **Noted** — `low` findings that need no fix now and the `[low] debt: …` lines of a later round;
  one line each in the ticket's result section, by the same commit.
- **Dismissed** — findings you refuted, each with a one-line reason. Deciding not to fix a finding
  does not refute it: such a `med` or `low` finding belongs to Consider.

No finding is dropped silently: what goes to no other group goes to Dismissed, so the owner sees
what was rejected and can overrule it. An empty group is written as "none".

**You do not take a `high` or `med` finding out of Act on alone.** A `low` finding you sort
yourself. A `high` or `med` finding that you would put into Consider, Noted or Dismissed, or whose
level you think is too high, goes back to the verifier first: before the verdict is recorded, send
the verifier your reason for each such finding through `SendMessage`. Its answer decides, finding
by finding:
- a finding the verifier withdraws, or agrees to lower or to set aside, goes to the group it agreed
  to, and its line says "agreed by the verifier";
- a finding the verifier insists on stays in Act on, at the verifier's level;
- if the verifier cannot answer any more, every such finding stays in Act on.

The same exchange is due when a `REJECTED` would leave Act on empty for another reason (its list
holds only `low` findings): ask the verifier which of them block; what it insists on goes to Act
on, whatever its level. The verdict you record is the one the verifier's answer carries, never your
own: `VERIFIED` only when the verifier itself says so. A `REJECTED` that stands therefore has at
least one finding in Act on, and the implementer never gets an empty list. That exchange is not a
rework round. `REJECTED: gate 3 …` is not a disagreement and has no findings to sort: it keeps its
own rule above. `REJECTED: no evidence: …` is not a disagreement either: it goes to Act on, and its
rework round produces the missing evidence (takes the screenshots, saves the log) rather than argues
with the verifier. The verifier's brief does not change: the verifier does not sort, it answers in its
own format.

**The recorded verdict carries the groups**, so they survive a session break. The first line of a
recorded `REJECTED` holds the Act on group — the rework list — and each other group that is not
empty follows as a line that starts with the group's name:

```
REJECTED: <Act on: the rework list>
Consider: <findings>
Noted: <findings>
Dismissed: <findings, each with its reason>
```

In a PR comment these lines are the comment's body. With `local-green` the first line is the subject
of the `gate: REJECTED: …` commit and the group lines are its body. In Silent mode the group lines
follow the `gate: REJECTED: …` line in the ticket file. No group line starts with `REJECTED` or
`gate:`, so the counts above still count verdicts only.

**The two report lines** close every recorded verdict, `VERIFIED` and `NARROW: …` too: the gate's
depth and what the agents of that round spent. They follow the verdict and its group lines:

```
REJECTED: <Act on: the rework list>
Consider: <findings>
Review depth: <depth> — <where it came from>, scale 2026-12
Review tokens: <subagent tokens of the round> | not measured
```

`<where it came from>` is `argument`,
`owner's word`, `review.depth.wave` or `default: the profile has no review.depth.wave`. The tokens
are the sum of the token counts the finished agents of the round report in their results (the
verifier, the reviewers, the sceptics); an agent whose result shows no count makes the line
`Review tokens: not measured`, never an estimate. The two lines are never the first line, and
neither starts with `REJECTED` or `gate:`: the counts of rounds and worfy's reading of a PR's
verdict (its first line) do not see them.

Source: pstack, `pstack/skills/interrogate/SKILL.md` and
`pstack/skills/interrogate/references/lead-judgment.md`, commit
`ccb5507cec1546dc88135c1139c811e6c59115ba` of `cursor/plugins` (MIT, Copyright (c) 2026 Lauren Tan)
— the four groups, the limit of 5 and the reason to show what was dismissed. The group names are
pstack's; the rules are reworded, not copied. The exchange with the verifier and the group lines of
the recorded verdict are this project's own rules.

`REJECTED` (except `REJECTED: gate 3 …` — see above) gets exactly one rework round (the exception is
the narrow round below), then the gate again. **The same implementer while its cache lives.** A
rework round — after a `REJECTED`, and after a red CI with the brief `Rework: <epic>/<NN>, round <n>
(red CI)` (the failing job, the names of the failing tests, at most 40 lines of its log) — goes
through `SendMessage` to the same implementer when its last report came less than 1 h before this
brief: the agent keeps its prompt cache for 1 h (`cacheTtl: 1h` in `agents/implementer.md`), its
tree and its branch are still there, and it rebases and pushes to the same branch. Older, or a
report time you do not know — a new agent `worfy:implementer` with the rework brief below, on the
same branch: past its cache the old agent's first message re-reads its whole context, often 100k
tokens and more, while the brief is a few thousand. The rule holds only for agents of the Agent
tool: `SendMessage` to an agent of a Workflow starts a second copy of it, so a Workflow's
implementer always gets a new agent.
For a new agent the previous round's worktree is idle: remove it and launch the new agent with the
Agent parameter `isolation: "worktree"`, which gives it a fresh tree of its own. What happens to
the branch depends on where it lives:
- `pr-green-ci`: `git worktree remove <worktree>`, then the block below decides on the local branch
  by `git ls-remote --exit-code --heads origin <branch>`: exit 0 (on origin) — fetch it, and `git
  branch -D <branch>` only when the local tip is in origin's (`git merge-base --is-ancestor <branch>
  origin/<branch>`); then the new agent checks it out from origin. Local commits not on origin keep
  the branch, and the new agent takes the local branch; exit 2 (never pushed) — the
  branch stays, as with `local-green` below; any other exit — the branch stays, and the wave report
  says why.
- `local-green` or a repository without `origin` — nothing is pushed, and the local branch is the
  only copy of the first round's commits and of the `gate: REJECTED` commits that count the
  rounds: `git worktree remove <worktree>` only, the branch stays (no `git branch -D`); the new
  agent checks out the local branch (`git checkout <branch>`; worktrees share the branches).

```bash
git -C <repo> worktree remove <worktree>; echo "EXIT=$?"
git -C <repo> ls-remote --exit-code --heads origin <branch> >/dev/null; rc=$?
case $rc in
  0) if ! git -C <repo> fetch -q origin <branch>; then echo "KEEP: fetch failed, <branch> kept"
     elif git -C <repo> merge-base --is-ancestor <branch> origin/<branch>; then
       git -C <repo> branch -D <branch>   # all on origin: the new agent fetches it
     else echo "KEEP: <branch> has local commits not on origin (the new agent takes it)"; fi ;;
  2) echo "KEEP: <branch> never pushed, the local branch is its only copy" ;;
  *) echo "KEEP: ls-remote exit $rc, <branch> not deleted (say so in the report)" ;;
esac
```

If `git worktree remove` refuses (untracked or modified files), look at what is there instead of
forcing it. Either way the new agent rebases first. Never send it into an existing tree:
`EnterWorktree` refuses a subagent started at the repository root, by `path` and by `name`. Every
rework round of this skill follows this rule: a `REJECTED`, a narrow round, a red check
(section 4), the culprit of a red set (section 4), a reverted PR.

**The rework brief**:

```
Rework: <epic>/<NN>, round <n>        # after a red CI: round <n> (red CI)
Repository: <repo>
Ticket: <F tickets.path for NN>; spec: <F tickets.spec>
PR: <N>                               # local-green: none
Branch: <branch>
Worktree: your launch tree (isolation "worktree") — git fetch origin <branch>
                          # and git checkout -B <branch> origin/<branch>
                          # local-green, no origin or never pushed: git checkout <branch>
                          # SendMessage to the same implementer: "your tree as you left it"
Head: <sha>               # the branch HEAD before the rework; the implementer rebases it first
Findings: <the Act on group of the recorded `REJECTED` | the failing tests of the red run>
                          # red CI: the failing job, the names of its failing tests,
                          #   at most 40 lines of its log
Verifier report: <the recorded verdict: PR comment URL, gate: commit or ticket file | the run log>
Cover every new behaviour of the rework with a test. A rule of the rework in a class of
`risk-classes.md` also gets a mutant of that change, and its test goes red on it; a rule outside
every class may go without one. Think through races in async code — rework rounds have
introduced defects themselves.
        # plus the Files, Wave neighbours' files, Scratchpad, Write to ~/.claude, Temporary HOME,
        # GUI checks and Browser roles lines of the first brief (section 2)
```

**The second gate round checks the rework round; it does not search everything again.** The
brief gives the first round's list — the Act on group of the recorded `REJECTED`, without the lines
of the other groups — and the diff of the rework only: `git diff <sha>..HEAD`,
where `<sha>` is the head after the rebase the rework starts with, as the implementer names it in
its PR comment (local-green: its report) — not the brief's `Head`, which is from before that
rebase. The PR comment keeps it across a session break. A second-round `REJECTED` is given only
for: (a) a first-round item that is neither fixed nor refuted; (b) a defect introduced by the
rework's changes; (c) a new high-severity defect. Only the items of that list count for (a): what
the first round put into Consider, Noted or Dismissed — a `high` or `med` finding only with the
verifier's agreement — is not ground (a). Everything else new is `[low] debt: …`: it does
not block, the verdict carries it as a line (`VERIFIED; debt: …`), and the documents commit
(section 4, item 4) moves it into the ticket's result section. Without this rule a fresh verifier always finds
something new, and a ticket on the critical path blocks everything that depends on it.

A second `REJECTED` takes the ticket out of the wave: a `blocked` row in the report table,
`ticket block` in the documents PR (section 4, item 4; with `local-green` — in the wave's documents
commit described there). The exception is the **narrow fix round**:
a ticket on the critical path — it has ≥3 transitively dependent tickets that are not `done` (by
`blockedNums` from `epic-status --json`) — whose confirmed second-round findings are not
high-severity. Sceptic agents confirm them — one `worfy:reviewer` agent per finding, tasked with
refuting it; sceptics only read, and if a refutation needs a run, each gets its own worktree
(`F worktree.reviewer`), not the implementer's. Then — one more rework round on exactly the
findings that stood, and a gate of that round only, on the same three grounds. Narrow-round
verdicts carry a prefix: `NARROW: <findings that stood>` before the rework, then `NARROW: VERIFIED`
or `NARROW: REJECTED: …`; `NARROW: REJECTED` takes the ticket out of the wave. A leaf ticket gets
a narrow round only by the owner's decision. How many tickets stand behind the removed one is
counted from tickets actually removed from the wave, not from those skipped in it as already
merged.

<!-- shortcut: accepts the old Russian token, remove after the next release -->
**The narrow round without a human** (worfy Autopilot). What decides is that a question to the
owner is declined automatically (see section 2); the wave then usually came as "tickets NN, NN of
epic X" or its older form "Ticket-ы NN, NN эпика X". Nobody answers, so for a ticket on the
critical path with a second `REJECTED` the rule decides, without a question and without waiting:
- every finding that stood against the sceptics is medium or low, none high — the ticket gets
  exactly one narrow round on those findings;
- otherwise the ticket gets `ticket block <epic> <NN> "<reason>" --waits owner --question "Rework or
  merge PR #<N> as is?" --option "Rework: <the findings>" --option "Merge as is"` and a `blocked`
  row in the report. That
  is the case when a high-severity finding stood (no narrow round), when the narrow round ended in
  `NARROW: REJECTED`, and when the same ticket would need a second narrow round.

A leaf ticket gets no narrow round in Autopilot: `ticket block` with `--waits owner` and the same
`--question` and `--option` lines, a `blocked` row, and a line in the
state file's list of what waits for the owner: "narrow round for a leaf ticket — the owner's
decision" (in the docs' language). The
critical path, the sceptics, the three grounds of the narrow round's `REJECTED` and the `NARROW: …`
verdicts recorded as above do not change. There is no marker for worfy besides the `NARROW:`
verdicts: its run journal reads them from the PR comments. A session with a human keeps the rule
above as it is.
The gate is closed when every ticket of the wave has a verdict.
