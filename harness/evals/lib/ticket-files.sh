#!/usr/bin/env bash
# ticket-files.sh <epic> — run by the scaffold.sh of a case whose skill writes the tickets of
# <epic>, after lib/demo-project.sh. It writes <repository>/.git/eval-finish.sh, which the session of the run starts as
# its last step (prompt.md): that script puts the map of the epic, when there is one, and every file of
# .scratch/<epic>/issues/ into .git/eval-tickets.md, in the order of their names, each after a line `=== <file name> ===`.
#
# Why: the regex graders of the case read .git/eval-tickets.md. No grader type of `claude plugin eval` reads a file
# whose name it does not know, and a grader of the Write calls does not see a ticket written with a shell command:
# claude-sonnet-5-5 often writes them so, and `Write called 0x` failed the runs whose tickets were on disk
# (worfy-polish ticket 271). Not a git hook: Claude Code runs git with repository hooks off.
set -euo pipefail

epic="${1:-}"
case "$epic" in "" | *[!a-z0-9-]*) echo "usage: ticket-files.sh <epic>" >&2; exit 2 ;; esac
script="$(git rev-parse --git-common-dir)/eval-finish.sh"
cat >"$script" <<'FINISH'
#!/bin/sh
# The eval case of this folder (harness/evals/lib/ticket-files.sh), not the demo project. Prints nothing, exits 0.
out=$(git rev-parse --path-format=absolute --git-common-dir)/eval-tickets.md || exit 0
: >"$out"
for file in .scratch/@EPIC@/map.md .scratch/@EPIC@/issues/*.md; do
    [ -f "$file" ] || continue
    printf '=== %s ===\n' "${file##*/}" >>"$out"
    cat "$file" >>"$out"
    echo >>"$out"
done
exit 0
FINISH
text="$(cat "$script")"
printf '%s\n' "${text//@EPIC@/$epic}" >"$script"
