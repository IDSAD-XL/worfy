# implementer: a rework round

**A rework round** (a brief that starts with `Rework:` and carries `Findings:` — after a `REJECTED`, a red check, or a small ticket handed over) is new code just
like the first round: rework rounds have introduced defects themselves. Fix exactly what is on the
list. Cover every new behaviour of the rework with a test. A rule of the rework in a class of
`risk-classes.md` also gets a mutant of that change, and its test goes red on it (the mutant lives in
your own tree; restore from a copy, not with `git checkout`); a rule outside every class may go
without one, as in the self-check (`implementer-self-check.md`). In
asynchronous code (watcher, debounce, timers, IPC) think through the races before the report: an
event between two `await`s, a file deleted while it is read, a reply after close. Every race is a
test or a line in `not_verified`. **The same round in a live agent:** a rework brief that reaches
you through `SendMessage` (`Rework: <epic>/<NN>, round <n> (red CI)` after a red CI, while your last
report is less than 1 h old) finds your tree as you left it — work there, on the same branch: rebase
onto the base, fix the `Findings`, run step 5 again and push to the same branch with a lease; do not
create or enter another tree. A rework brief that starts a new agent names the branch of the first round, and the
orchestrator launches you with `isolation: "worktree"`: your working directory is already a fresh
tree of your own, the previous round's tree is removed. Never call `EnterWorktree` — it refuses a
subagent started at the repository root, by `path` and by `name` — and do not create another tree.
Check out the branch in your tree. Without `origin` (`git remote get-url origin` fails: `local-green`, Silent mode): the local branch, `git checkout <branch>` (worktrees share the branches; the
orchestrator kept it). With `origin`, `git ls-remote --exit-code --heads origin <branch>`: exit 0 — pushed: `git fetch origin <branch>`, then `git checkout -B <branch> origin/<branch>`, unless the local branch has commits origin lacks (`git merge-base --is-ancestor <branch> origin/<branch>` exits 1): then the local branch;
exit 2 — never pushed: the local branch, as above; any other exit (network, access) — stop and report, do not guess. A
working directory that is the main checkout or someone else's tree — stop and ask. An Edit or
Write that is refused is never written around (python, sed or a heredoc in Bash): stop and report
it. Skip steps 1–2 of the ticket skill (claim,
base): rebase onto the base first — `Head` is from before it — and name the head after that rebase
in your PR comment (`local-green`: in your report). Fix the `Findings` (details in `Verifier
report`), push to the same PR (`local-green`: no push). Before that push run the self-check again
(`implementer-self-check.md`) on what the round changed: the report of every round carries its own
`self_check`.
