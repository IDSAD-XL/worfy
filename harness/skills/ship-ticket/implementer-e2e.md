# implementer, step 5: e2e tests

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

E2e tests, if the profile sets `commands.e2e`: run only the e2e files the ticket touches — the
ones it adds or changes and the ones its tests section names — with
`<commands.e2e> <files>; echo "EXIT=$?"`. The whole e2e suite is not yours to run: CI on the
PR head runs the e2e files the diff asks for (or all of them, as the project's rules say), every
push to the main branch runs them all, and the project's final CI check (for example `ci-ok`) is
the merge condition; or the orchestrator runs the suite in `gate full` before the merge when
`workflow.merge_gate` asks for one. Repeats (`--repeat-each`) and CPU load — only when the ticket's list of what "done" means
asks for them. The e2e lock, if the project has one, is described in the profile's `rules.md`.
A profile without `commands.e2e` has no rule here.

The lock can be held by the orchestrator's `gate full` for longer than your prompt cache lives, so
wait for it at most 2 min, in the same Bash command as your e2e run. The command below is that run:
it stands in place of the whole lock command of `rules.md` — the wait loop, the background `touch`
and the `trap` — and only a check of the screen that `rules.md` puts before the lock stays, before it.
It holds the lock while your files run, releases it and prints their exit code. When the lock is
still held after 2 min, nothing runs: it prints `e2e: deferred to gate full: <files>` and exits with
code 75. Put that line into `not_verified` with its reason; the report never calls those e2e files
green. They run in the PR's final CI check or the orchestrator's `gate full`, whichever the project's
merge condition is. Never remove a lock yourself, however old: the command takes over the lock of a
holder that no longer runs, and one older than 30 min, itself.

```bash
node "${CLAUDE_PLUGIN_ROOT}/lib/e2e-lock.cjs" run "<workflow.e2e_lock>" --wait 120 -- <commands.e2e> <files>; echo "EXIT=$?"
```
