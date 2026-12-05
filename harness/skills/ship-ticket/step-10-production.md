# ship-ticket, step 10: Check production

Only with `pr-green-ci` and if `F deploy` exists; absent or `null` — "step 10 skipped: the project
does not deploy".

How it deploys — `F deploy.how`. Access to the stand — `F deploy.auth`, the environment variables
needed — `F deploy.env`. The block below runs whole, together with the `sha=` line: shell state does
not persist between calls. Start it in one Bash call with `run_in_background: true` and
`timeout: 7200000` and end the turn; read it at its notification. `F deploy.ci_run_check` prints the
`status` and the `conclusion` of every CI run of `$sha`, as `gh run list --commit $sha --json status,conclusion`
does: the block waits, 50 min at most, while it prints nothing or `[]` or a run is `queued`, `in_progress`, `pending`,
`waiting` or `requested`. The last output still names one of these or no run, or the session died meanwhile — start the
same call again: it only reads. A run `completed` without `success` — the deploy failed, and production
is "not verified":

```bash
sha=$(gh pr view <N> --json mergeCommit --jq .mergeCommit.oid)
n=0; until r=$(<F deploy.ci_run_check>); echo "$r"; case "$r" in (""|"[]"|*queued*|*in_progress*|*pending*|*waiting*|*requested*) [ "$n" -ge 50 ] ;; (*) true ;; esac; do n=$((n + 1)); sleep 60; done   # the check uses $sha
got=$(<F deploy.production_check>); echo "EXIT=$? commit=$got sha=$sha"
```

The expectation is `F deploy.production_expect`: a non-zero `EXIT`, an empty `commit`, or a
`commit` not equal to `$sha` — production is "not verified". Then repeat the smoke tests: where
they are and how to repeat them without running what is forbidden locally — `F deploy.smoke`. The
stand's password never goes into command arguments (it is visible in the process list) — only the
way `F deploy.production_check` passes it. Without an answer from the live address the deploy does
not count as verified.
