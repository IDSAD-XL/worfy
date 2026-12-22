# implementer, step 5: the gate's verdict

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

After the gate, `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>; echo "EXIT=$?"`.
The answer's `worktree` must be your tree, as `git rev-parse --show-toplevel` prints it there: any
other value, `null` too, is not green, like `stale` — the answer is about another tree.
The gate is green only with `"outcome": "green"` and `"current": true` (exit `0`). Any other answer
is not green, and the work is never called green on it: `red` (exit `2`) — fix it; any other
`outcome` — put it into `not_verified` with its `reason`. A gate stopped by a signal is
`interrupted` once its run began; stopped earlier, it leaves the verdict of an earlier run, green
only while it is `current`. Exit `127`: node is not on PATH; neither gate nor verify ran — put it
into `not_verified` with that code.

A project the gate does not cover — `"outcome": "none"` (nothing ran), or `unverified` whose
`reason` says the project is not registered — gets the check of `commands.verify`
instead: `<commands.verify>; echo "EXIT=$?"`, bare, once. Its exit code is the verdict, and the
report says the gate did not run.
