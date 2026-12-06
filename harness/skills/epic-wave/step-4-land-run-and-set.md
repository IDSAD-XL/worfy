# epic-wave, section 4: the run of land, the set of a wave, the gate full of one PR

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

In Silent mode `land` opens no documents PR (`ticket done` is the orchestrator's, in the Workflow
folder), and the Evidence lines are the orchestrator's too: after the verdict and the CI, before
`ticket done`, `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> review pass --ref "PR #<N>" --sha <head>`
and `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> ci-check pass --ref "<run URL>" --platform ci --sha <head>`
write them into the ticket files in the Workflow folder. Then, with `run_in_background: true` and
`timeout: 3500000` (the turn ends). At its notification with a PR that still waits for CI, at the limit,
or after a session break — the same command again: `land` goes on from the state file. Never a second
one beside it: two runs of `land` on one state file are not kept apart, so the next starts only once the
first has ended (at the limit Claude Code has stopped it; `land` lets go of the main-branch lock on a signal it can catch, and
after a SIGKILL the lock counts as stuck 90 min later):

```bash
LAND_WATCH_S=3000 "${CLAUDE_PLUGIN_ROOT}/bin/land" <state file> --watch; echo "EXIT=$?"
```

`--watch` repeats the pass every 5 min while a PR waits for CI, for at most `LAND_WATCH_S` seconds (50 min
here). A wait for the main-branch lock comes on top, up to 90 min behind the lock of a dead session, and
`land` prints only at its end: so the call's own limit is under an hour, since a background command
silent for an hour stops an Autopilot run. The output is one
line per PR — `#N merged <sha>` or `#N waits: <reason>`, then `docs queued: …` for each PR whose
documents are queued (or `docs of #N wait: <reason>`), the documents PR of a flush or of `--docs now`
the same way as a PR; a merged PR that
changed verification paths ends its line with ` — verification paths: <paths> (trail of <epic> <NN>)`,
and one that added a verification path to a trail with `added to the trail of <ticket file>: <paths>`; a PR
that waits for the owner's mark reads `#N waits: the owner's mark: verification paths added to the trail of
<epic> <NN>` — then
`LAND=green` (`EXIT=0`: everything merged), `LAND=red` (`EXIT=2`: a red final check, a failed review
or Check, a red documents check) or `LAND=unverified` (`EXIT=3`: something waits for CI, a mark or a
rebase). `EXIT=1` — the state file is wrong, the message says how; a `ci_check` other than
`F workflow.ci_check` is such a state file. With no `workflow.ci_check` in the profile the state file's check
stands, and one output line says so. The full log is `<state file>`
without `.json`, plus `.log`. A `waits` PR: red CI — a rework round or the project's quarantine rule;
no `review` — section 3; `conflict: rebase` (or `BEHIND: … rebase` under protection that requires an
up-to-date branch) — the implementer rebases; a Check mark missing —
the Check's verdict, as "Checks before merge" says; a changed head — verify it and write a new state file. After a session break, run the same command on the same file: a PR merged before
is not merged again, and the documents PR goes on from where it stopped.

The set is the wave's PRs with `VERIFIED` (no `agent-review` in the Pipeline — without it) and green
CI on their head, in merge order (with `F workflow.ci` `batch`: `VERIFIED` and `mergeable`
`MERGEABLE` — no CI on the head, and red or missing checks do not keep a PR out), that the block of
"Checks before merge" calls `ready`. `PLATFORM=(…)` lists those it calls `ready, PLATFORM`: a Check
ran on them, it was not `skipped`. **With no `check` Stage in the Pipeline** the marks cannot tell
them, and the rule in words stays: `PLATFORM=(…)` lists the platform PRs — those the project's rules
send to another platform's verdict — and each of them merges the old way only after that verdict on
its head (the other platform's gate full: exit code 0 and the line `[gate] green (…)`; a gate of the
release before prints the same line with a Russian word in place of `green`: the same verdict, for one
release). They and the PRs with the label `F cross_machine_gate.label` stay out of the
set, and so do the PRs `wave-gate` takes out (`DIRTY` — a conflict with the set, and the culprit of a
red set): each of them is merged the old way, as with `"each"`, with its Check marks on its new head
(with no `check` Stage — plus the other platform's verdict for a platform PR). A PR
that becomes ready after `check` started waits for the next set. PRs of the set are not rebased and
their CI is not run again before the merge: CI was green on the head, and each merge runs CI on the
push to the main branch (with `batch` there is no CI on a head or on a push: one CI run on the main
branch after the wave, below). `wave-gate` looks at neither checks nor `mergeStateStatus`. It takes the e2e lock (`F workflow.e2e_lock`) for each gate run
and the main-branch lock for the merges itself: do not wrap it in the lock command above.

The screen, on a Mac: a locked screen shows no Electron window, and every e2e fails on its first
window. `wave-gate check` and `wave-gate merge` each keep the display awake while they run
(`caffeinate -d -w <own pid>`, when `caffeinate` is in PATH); between the commands — waiting for CI,
reviews — nothing does outside an Autopilot run. Before each gate run `check` asks `ioreg` whether the
screen is locked: locked — the line `screen locked: gate full waits`, and it waits for the unlock
without holding the e2e lock. Leave it waiting: that is neither an error nor a red run. A red run in
which an e2e script (`test:e2e`, `test:package`) failed while the screen was locked is not red either:
it runs again after the unlock (three runs at most, then `STATUS=unverified`). A gate full outside `wave-gate` (`"each"`, PRs merged the old
way) on a Mac starts only after `ioreg -n Root -d1 | grep -o '"IOConsoleLocked" = [A-Za-z]*'` shows
`No`; with `Yes`, wait for the unlock and do not count a run that failed meanwhile as red.

That gate full of one PR (`"each"`, and a PR merged the old way) runs under the e2e lock
(`F workflow.e2e_lock`) with the lock's semantics unchanged — older than 30 min is abandoned, a
heartbeat `touch -c` every 5 min — and, like `wave-gate`, says who holds it: `holder.json` in the
lock directory names the PR, `gate-full`, the shell's pid and the start time; it goes with the
lock. The heartbeat touches the lock only while its `holder.json` still names this shell's pid,
and it ends once that shell is gone (`kill -0 $$`): a heartbeat that outlived its shell (`kill -9`,
a Bash call cut off by its timeout) keeps neither its own abandoned lock nor another agent's new
one alive. While the shell lives the heartbeat does not end on its own, even when the lock was
taken over, so the trap never signals a pid that is already free. In Git Bash
on Windows (the heartbeat has a `/proc/<pid>/winpid`) the EXIT trap does not stop the heartbeat
with `kill -STOP`: there a `kill -KILL` after a `kill -STOP` can leave the process alive and deaf
to every signal, and a `wait` for it never returns (one run in seven hung for 2 hours). The trap
kills the heartbeat and its `sleep` with `kill -KILL`, waits for the heartbeat at most 2 s, and
waits for it only once it is gone. Not `/usr/bin/kill -f`: when its target outlives the signal by
200 ms, Git for Windows' `kill -f` walks the Windows processes by the parent pid each recorded at
its start and sends SIGKILL to every MSYS process-group leader it meets; Windows gives the pid of
an ended process to the next one, so the walk also reaches processes of other sessions and tests
(the most likely cause of process-group leaders of another test ending together with code 2304 in
CI). `kill -KILL` goes by MSYS pid, which
the runtime does not give out again for millions of processes, and reaches only its target: the
heartbeat and its `sleep` and `touch` start no native program to wait for. A `sleep` that is still starting when the trap runs may not be visible yet and run out its
5 min, its output on `/dev/null`; before this trap every heartbeat `sleep` there did, because Git
Bash has no `pkill`. Elsewhere the trap stops the heartbeat, and `ps` shows it stopped while a
`fork` it began before the stop may still be under way: the child shows up later, under load
hundreds of ms later (measured on macOS). So every 0.05 s, while the heartbeat is still stopped,
the trap ends any child of it that `ps` shows not yet ended, until three passes in a row find none
(at most 2 s); a fork slower than that still leaves a `sleep` for its 5 min. A child that is
already ended does not count: the stopped heartbeat cannot reap it, it stays a zombie, and on
Linux `pkill -P` matches a zombie, so a loop on its exit code ran all 2 s every time. One Bash call with `run_in_background: true` and
`timeout: 7200000`; the turn ends, and its end arrives as a notification (it reached its limit or the
session died — run it again):

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
L=$(F workflow.e2e_lock); [ "$L" = null ] && L=                # no lock in the profile — none taken
while ioreg -n Root -d1 2>/dev/null | grep -q '"IOConsoleLocked" = Yes'; do echo "screen locked: waiting"; sleep 30; done
if [ -n "$L" ]; then
  until mkdir "$L" 2>/dev/null; do
    if [ -n "$(find "$L" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then rm -f "$L/holder.json"; rmdir "$L"; fi   # older than 30 min — abandoned
    echo "e2e lock is held: waiting"   # a line each turn: a silent hour stops an Autopilot run
    sleep 20
  done
  printf '{"prs":[%s],"what":"gate-full","pid":%s,"since":"%s"}\n' <N> "$$" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$L/holder.json"
  ( while sleep 300; do kill -0 $$ 2>/dev/null || exit 0; grep -q "\"pid\":$$," "$L/holder.json" 2>/dev/null && touch -c "$L" 2>/dev/null; done ) >/dev/null 2>&1 & HB=$!   # its sleep holds no output open; ends with its shell, so the trap never signals a freed pid; touches only our lock
  trap 'if [ -e /proc/$HB/winpid ]; then { c=; for f in /proc/[0-9]*/ppid; do read -r p 2>/dev/null <"$f" && [ "$p" = "$HB" ] && { f=${f%/ppid}; c="$c ${f#/proc/}"; }; done; kill -KILL $HB 2>/dev/null; [ -n "$c" ] && kill -KILL $c 2>/dev/null; w=0; while [ $w -lt 20 ] && kill -0 $HB 2>/dev/null; do w=$((w + 1)); sleep 0.1; done; kill -0 $HB || wait $HB; } 2>/dev/null; else kill -STOP $HB 2>/dev/null; w=0; while [ $w -lt 200 ] && ps -o stat= -p $HB 2>/dev/null | grep -qv T; do w=$((w + 1)); sleep 0.01; done; pkill -P $HB 2>/dev/null; e=0; w=0; while [ $e -lt 3 ] && [ $w -lt 40 ]; do sleep 0.05; w=$((w + 1)); k=; for p in $(ps -A -o pid=,ppid=,stat= | awk -v h=$HB "BEGIN { while ((getline l) > 0) if (split(l, f) == 3 && f[2] == h && f[3] ~ /^[^Z]/) print f[1] }"); do kill $p 2>/dev/null; k=1; done; if [ -n "$k" ]; then e=0; else e=$((e + 1)); fi; done; kill -KILL $HB 2>/dev/null; kill -CONT $HB 2>/dev/null; wait $HB 2>/dev/null; fi; grep -q "\"pid\":$$," "$L/holder.json" 2>/dev/null && rm -f "$L/holder.json"; rmdir "$L" 2>/dev/null' EXIT   # Git Bash: no STOP, the wait is bounded; elsewhere pkill once ps shows it stopped, then kill its children until 3 passes find none but zombies; only our holder.json
fi
(cd <PR worktree> && GATE_SCOPE=all node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" full </dev/null); echo "EXIT=$?"
```

The state file of the set — one file per set, a new set gets a new file. `<main lock>` is the path
of the main-branch lock above:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
S=<state file>                                 # e.g. <orchestrator scratchpad>/wave-gate-<epic>-1.json
PRS=(<PR numbers in merge order>)              # the "ready" lines of the Checks block: VERIFIED, CI green (batch: MERGEABLE)
PLATFORM=(<platform PR numbers>)               # its "ready, PLATFORM" lines; none: PLATFORM=()
node - "$S" <repo> <main branch> "$(F workflow.e2e_lock)" "$(F commands.prepare_tree)" "$(F cross_machine_gate.label)" <main lock> "${#PRS[@]}" "${PRS[@]}" "${PLATFORM[@]}" <<'NODE'
const fs = require("fs"), { execFileSync } = require("child_process")
const [file, repo, branch, lock, prepare, label, mainLock, count, ...rest] = process.argv.slice(2)
const platform = rest.slice(+count), val = (v) => (v === "" || v === "null" ? null : v)
const prs = rest.slice(0, +count).map((n) => {
  const p = JSON.parse(execFileSync("gh", ["pr", "view", n, "--json", "number,headRefOid,labels"], { cwd: repo, encoding: "utf8" }))
  return { number: p.number, head: p.headRefOid, labels: p.labels.map((l) => l.name), platform: platform.includes(n) }
})
fs.writeFileSync(file, JSON.stringify({ repo, branch, e2e_lock: val(lock), prepare: val(prepare), cross_machine_label: val(label), main_lock: mainLock, prs }, null, 2) + "\n")
NODE
echo "EXIT=$?"
```

The check runs up to 2+⌈log₂ N⌉ gate full runs of about 12 min each, more than one Bash call
holds: run it with `run_in_background: true` and `timeout: 3500000` (under an hour: a background command
silent for an hour stops an Autopilot run, and the wait for a locked screen prints one line), and read its output when it ends. After that limit or a session
break, run the same block again: it goes on from the state file without repeating a finished gate
run; when the main branch has moved meanwhile, it checks the set again.

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/wave-gate" check <state file>; echo "EXIT=$?"
```

- `EXIT=0` (`STATUS=green`) — merge the set. `flaky` in the state file — the first run was red and
  the repeat green: the failing tests go into the wave report as a flaky test. `STATUS=empty` — all
  PRs are out of the set.
- `EXIT=2` (`STATUS=red`) — red twice; the bisection named `culprit`. Merge `green_prefix` (the
  merge block does exactly that); the culprit goes to a rework round (section 3, a fresh implementer) with
  the log of its run (`runs[].log`); the PRs after it go into the next set.
- `EXIT=3` (`STATUS=unverified`) — could not verify: nothing is merged. Fix the cause named in the
  log of the last run and run the same check again.
- `EXIT=1` — an error, the message says which; the temporary worktree is removed. Nothing is merged.

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/wave-gate" merge <state file>; echo "EXIT=$?"
```

`EXIT=0` — merged, the main branch has exactly the checked tree after each PR. `EXIT=4` — stopped:
`merge.stopped` in the state file names the PR and the reason (`base moved` before the first merge
— nothing merged, check again with a new state file; a tree mismatch or a failed `gh pr merge` — the
PRs after it are not merged). After a stop, run gate full on the main branch (the project's lock
command); the PRs not merged go into a new set.
Red CI on the main branch after the set's merges: the rule of "A red push run on the main branch"
below. With `F workflow.ci` `batch` there are no push runs: the rule for a red batch CI run is below.
