# ship-ticket, step 6: the gate's verdict

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

Run the gate with stdin closed (`</dev/null`): on an open stdin that sends nothing it waits 2 s
before it starts (the bash gate before it waited on `cat` forever: a ticket once stood like that
for ten hours). Then `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>; echo "EXIT=$?"`,
where `<worktree>` is the tree the gate ran in. What is green is defined in the common rules, section
`Evidence before "green"`. An answer that is not green: `red` (exit `2`) — fix it. On any other
`outcome`, or an answer about another tree, do not merge and do not call the ticket done: the work is
not verified, and its `outcome` and `reason` go into the report as "not verified". A gate stopped by
a signal is `interrupted` once its run began; stopped earlier, it leaves the verdict of an earlier
run, green only while it is `current`.
Exit `127`: node is not on PATH; neither gate nor verify ran. On exit `127`, and on `unverified`
whose `reason` names a project that is not registered, the registry or the resolver, a human fixes
the environment. Where the gate does not cover the project (`"outcome": "none"`), the verdict is
`commands.verify` with its exit code, and the report says the gate did not run.
