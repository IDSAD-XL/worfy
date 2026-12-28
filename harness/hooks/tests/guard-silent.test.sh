#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 3: in a Silent project the guard refuses
# commit messages, branch names and PR texts that carry traces of the workflow, and with
# `attribution: off` the ones that carry Claude attribution lines; in a Full project with attribution on
# the same commands pass, and sections 1 and 2 (destructive git commands, pipes that eat the exit
# code) work as before.
# Run: bash harness/hooks/tests/guard-silent.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME (registry and profiles), CLAUDE_CONFIG_DIR, the Workflow folder and the
# repositories are temporary. At the end the test compares the real ~/.claude (the Harness parts) and
# ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
REAL_HOME="$HOME"
. "$HARNESS/bin/tests/real-home.sh"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
# node_path: C:/… in Git Bash on Windows, the spelling git prints and node reads; the registry's "match" must be
# in that spelling, or the guard does not find the project (/tmp/… is C:\tmp\… to node). Elsewhere: pwd -P.
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/sp" "$HARNESS_HOME/projects/fp"

R="$T/repo"; FR="$T/full"; WF="$T/wf"; NR="$T/new-repo"
for r in "$R" "$FR"; do
    git init -q -b main "$r" && echo 'export const a = 1' >"$r/a.ts" && git -C "$r" add -A && git -C "$r" commit -q -m init
done
git init -q -b main "$NR" && echo 'export const b = 2' >"$NR/b.ts"   # no commits yet
mkdir -p "$WF/.scratch/checkout-flow/issues"
printf '# 05 — x\n\nStatus: open\n' >"$WF/.scratch/checkout-flow/issues/05-x.md"
git -C "$WF" init -q -b main && git -C "$WF" add -A && git -C "$WF" commit -q -m init
cat >"$HARNESS_HOME/gate/config.json" <<EOF
{"repos":[
 {"key":"sp","match":"$R","profile":"sp","pm":"npm","root":{},"workspace":{}},
 {"key":"fp","match":"$FR","profile":"fp","pm":"npm","root":{},"workspace":{}},
 {"key":"sn","match":"$NR","profile":"sp","pm":"npm","root":{},"workspace":{}}
]}
EOF
printf '{"schema":2,"name":"sp","mode":"silent","attribution":"off","workflow":{"folder":"%s"},"tickets":{"root":".scratch/"}}\n' "$WF" \
    >"$HARNESS_HOME/projects/sp/profile.json"
printf '{"schema":2,"name":"fp","mode":"full","attribution":"on","tickets":{"root":".scratch/"}}\n' >"$HARNESS_HOME/projects/fp/profile.json"
mkdir -p "$FR/.scratch/checkout-flow/issues"   # the same epic name in the Full project

# guard <cwd> <command> → prints "deny: <reason>" or "allow"
guard() {
    local out
    # Git Bash on Windows rewrites an argument that looks like a POSIX path (`:/`): the command must reach jq as written
    out="$(MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1 jq -n --arg c "$2" --arg d "$1" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' | node "$GUARD")"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
expect() { # <description> <allow|deny> <cwd> <command> [substring of the reason]; the answer stays in $got
    got="$(guard "$3" "$4")"
    if [[ "$got" == "$2"* ]] && { [ -z "${5:-}" ] || [[ "$got" == *"$5"* ]]; }; then ok "$1"
    else bad "$1: want $2${5:+ ($5)}, got: ${got:0:400}"; fi
}

HD=$'git commit -m "$(cat <<\'EOF\'\nFix the button\n\nTicket 05\nEOF\n)"'
HD_CLEAN=$'git commit -m "$(cat <<\'EOF\'\nFix the button\n\nIt\'s safe now.\nEOF\n)"'
BODY_FILE=$'gh pr create --title "Fix" --body-file - <<\'EOF\'\nWhy: ADR-0042\nEOF'
printf 'Fix\n\nsee HANDOFF\n' >"$T/msg.txt"

# --- Silent project, attribution off -------------------------------------------------------
expect "silent: git commit -m with Ticket 05 -> deny" deny "$R" 'git commit -m "Fix the button, Ticket 05"' 'ticket number "Ticket 05"'
expect "silent: git switch -c <epic>/05 -> deny" deny "$R" 'git switch -c checkout-flow/05' 'epic/NN "checkout-flow/05"'
expect "silent: gh pr create --body with ADR-0042 -> deny" deny "$R" 'gh pr create --title "Fix the button" --body "Follows ADR-0042"' 'ADR number'
expect "silent: a commit without traces -> allow" allow "$R" 'git commit -m "Fix the withdraw button state"'
expect "attribution off: Co-Authored-By: Claude -> deny" deny "$R" $'git commit -m "Fix" -m "Co-Authored-By: Claude Opus <noreply@anthropic.com>"' 'Claude attribution "'
expect "silent: heredoc message with a ticket number -> deny" deny "$R" "$HD" 'Ticket 05'
expect "silent: heredoc message without traces (an apostrophe inside) -> allow" allow "$R" "$HD_CLEAN"
expect "silent: git commit -F <file> with HANDOFF -> deny" deny "$R" "git commit -F $T/msg.txt" 'HANDOFF'
expect "silent: gh pr create --body-file - from a heredoc -> deny" deny "$R" "$BODY_FILE" 'ADR-0042'
expect "silent: gh pr comment --body with the Workflow folder path -> deny" deny "$R" "gh pr comment 3 --body \"notes in $WF\"" 'Workflow folder path'
# The short flag -b carries a PR body the same way --body does.
expect "silent: gh pr comment -b with <epic>/03 -> deny" deny "$R" 'gh pr comment 5 -b "checkout-flow/03"' 'epic/NN "checkout-flow/03"'
expect "silent: gh pr create -b with ADR-0042 -> deny" deny "$R" 'gh pr create --title "Fix" -b "Follows ADR-0042"' 'ADR number'
expect "silent: gh pr edit --title=<epic> -> deny" deny "$R" 'gh pr edit 3 --title=checkout-flow' 'epic name'
expect "silent: git checkout -b <epic>/05 via git -C from elsewhere -> deny" deny "$T" "git -C $R checkout -b checkout-flow/05" 'checkout-flow/05'
expect "silent: cd <repo> && git checkout -b with a clean name -> allow" allow "$T" "cd $R && git checkout -b fix/withdraw-button"
expect "silent: git branch <epic> -> deny" deny "$R" 'git branch checkout-flow' 'epic name'
expect "silent: git branch -d <epic>/05 (deleting) -> allow" allow "$R" 'git branch -d checkout-flow/05'
expect "silent: git worktree add -b <epic>/05 -> deny" deny "$R" "git worktree add -b checkout-flow/05 $T/w main" 'checkout-flow/05'
expect "silent: -am cluster with Ticket-05 -> deny" deny "$R" 'git commit -am "Ticket-05 fix"' 'Ticket-05'
# Section 3 reads a command past its wrappers and in a shell's script, by the functions of the merge rules.
for c in 'env -u X git commit -m "Ticket 05"' 'env -u X -u Y A=1 git commit -m "Ticket 05"' 'timeout 60 git commit -m "Ticket 05"' \
         'sudo git commit -m "Ticket 05"' "bash -c 'git commit -m \"Ticket 05\"'" "env -u X bash -lc 'cd . && git commit -m \"Ticket 05\"'" \
         'pwsh -Command "git commit -m '"'Ticket 05'"'"' 'cmd /c git commit -m "Ticket 05"' 'env -u X gh pr comment 3 --body "Ticket 05"'; do
    expect "silent: $c -> deny" deny "$R" "$c" 'Ticket 05'
done
expect "silent: cd inside a shell's script does not move the command after it -> deny" deny "$R" "bash -c 'cd $FR'; git commit -m 'Ticket 05'" 'Ticket 05'
expect "silent: cd before a shell's script moves the script there too -> allow" allow "$R" "cd $FR && bash -c 'git commit -m \"Ticket 05\"'"
expect "silent: cd inside a shell's script moves the command after it there -> allow" allow "$R" "bash -c 'cd $FR && git commit -m \"Ticket 05\"'"
for c in 'env -u X git commit -m "Fix the button"' "bash -c 'git commit -m \"Fix the button\"'" 'pwsh -File x.ps1 -Command "git commit -m '"'Ticket 05'"'"' \
         "bash -c 'echo \"git commit -m Ticket 05\"'" 'env -u X git log --grep "Ticket 05"'; do
    expect "silent: $c -> allow" allow "$R" "$c"
done
expect "silent: echo of such a command is data -> allow" allow "$R" "echo 'git commit -m \"Ticket 05\"'"
# A heredoc inside a shell's script is text there too: no command, and what a commit or a PR sends from it is judged. The
# closing word stands right before the quote that ends the script, as agents write it, or the opening one is <<\"EOF\":
# with a plain pair of lines the reading of the whole command takes the body out before the script is read.
TRACED=$'\ngit commit -m "Ticket 05"\ngh pr create --title Fix --body ADR-0042\nEOF'
for c in $'bash -lc "cat > body.md <<\'EOF\'\ngh pr create --title Fix --body ADR-0042\nEOF"' "bash -c 'cat > body.md <<EOF$TRACED'" \
         "env -u X zsh -c 'tee body.md <<EOF$TRACED'" "sh -lc 'cd . && cat >> body.md <<-EOF$TRACED'" "bash -c 'bash x.sh <<EOF$TRACED'" \
         $'bash -c "bash -c \'cat > body.md <<EOF\ngit commit -m Ticket-05\nEOF\'"' \
         $'bash -c \'bash <<EOF\ncat > body.md <<X\ngit commit -m "Ticket 05"\nX\nEOF\'' "bash -c 'cat > body.md <<EOF$TRACED'; git commit -m 'Fix the button'" \
         $'bash -c \'git commit -F - <<EOF\nFix the button\nEOF\'' $'bash -c \'bash <<EOF\nls .scratch\ngit commit -m "Fix the button"\nEOF\''; do
    expect "silent: a heredoc in a script, no trace sent: $c -> allow" allow "$R" "$c"
done
for c in $'bash -c "git commit -F - <<\'EOF\'\nFix the button\n\nTicket 05\nEOF"' $'env -u X sh -lc \'git commit -F - <<EOF\nTicket 05\nEOF\'' \
         $'bash -c \'gh pr create --title Fix --body-file - <<EOF\nWhy: Ticket 05\nEOF\'' $'bash -c "bash -c \'git commit -F - <<EOF\nTicket 05\nEOF\'"' \
         $'bash -c "git commit -F -" <<EOF\nTicket 05\nEOF' $'bash -c \'bash <<EOF\ngit commit -m "Ticket 05"\nEOF\'' \
         $'bash -c \'cat <<EOF | sh -s\ngit commit -m "Ticket 05"\nEOF\'' $'bash -c \'bash <<EOF\ngit commit -F - <<X\nTicket 05\nX\nEOF\'' \
         $'bash -c "cat > body.md <<\\"EOF\\"\nIt\'s safe\nEOF\ngit commit -m \'Ticket 05\'"' $'bash -c \'cat <<EOF\ngit commit -m "Ticket 05"\''; do
    expect "silent: a heredoc in a script, a trace sent: $c -> deny" deny "$R" "$c" 'Ticket 05'
done
# A variable of a script ends with it; one set before the script is known inside.
for c in "M=$T; bash -c 'M=/nowhere; ls'; git commit -F \$M/msg.txt" "M=$T; env -u X sh -lc 'export M=/nowhere'; git commit -F \$M/msg.txt" \
         "M=$T; bash -c 'M=\$(pwd)'; git commit -F \$M/msg.txt" "M=$T; bash -c 'M=/nowhere; bash -c \"M=$T; git commit -F \\\$M/msg.txt\"'" \
         "bash -c 'M=$T; bash -c \"M=/nowhere\"; git commit -F \$M/msg.txt'" "M=$T; bash -c 'git commit -F \$M/msg.txt'" \
         "M=$T; bash -c 'bash <<EOF"$'\nM=/nowhere\nEOF\'; git commit -F $M/msg.txt'; do
    expect "silent: $c -> deny" deny "$R" "$c" 'HANDOFF'
done
expect "silent: a file behind a variable only a script before it set is not found -> deny" deny "$R" \
    "bash -c 'M=$T'; gh api repos/o/r/issues/7/comments -F body=@\$M/reply-clean.md" 'cannot expand'
# The merge rules, which run after this section, still expand such a variable where the script itself uses it.
expect "a merge in a folder behind a variable of the same script is asked about -> deny" deny "$T" "bash -c 'M=$R; cd \$M && gh pr merge 1 --squash'" 'land --check'
expect "silent: commits in the Workflow folder are not checked -> allow" allow "$WF" 'git commit -m "checkout-flow: Ticket 05 done, HANDOFF"'
mkdir -p "$R/.scratch/checkout-flow"; echo n >"$R/.scratch/checkout-flow/n.md"
expect "silent: git add -A && git commit takes an untracked .scratch file -> deny" deny "$R" 'git add -A && git commit -m "Fix it"' '.scratch'
for c in 'env -u X git add -A && env -u X git commit -m "Fix it"' "bash -c 'git add -A' && git commit -m 'Fix it'"; do
    expect "silent: $c takes an untracked .scratch file -> deny" deny "$R" "$c" '.scratch'
done
expect "silent: a commit with no git add leaves an untracked .scratch file alone -> allow" allow "$R" 'env -u X git commit -m "Fix it"'
git -C "$R" add -f .scratch
expect "silent: a staged .scratch file under a clean message -> deny" deny "$R" 'git commit -m "Fix it"' 'index file names .scratch/checkout-flow/n.md'
git -C "$R" rm -rq --cached .scratch && rm -rf "$R/.scratch"

# --- the repository a command writes into ------------------------------------------------------------
# The folder is read as the shell of the command reads it: `~`, $HOME, $PWD, a variable of the command, pushd and popd.
# S and F: the Silent and the Full repository, both under a home folder the shell can name.
S="$HOME/s"; F="$HOME/f"
cp "$HARNESS_HOME/gate/config.json" "$T/config.folders"
for r in "$S" "$F"; do git init -q -b main "$r" && echo 'export const d = 4' >"$r/d.ts" && git -C "$r" add -A && git -C "$r" commit -q -m init; done
node -e 'const fs = require("fs"), [f, s, full] = process.argv.slice(1), c = JSON.parse(fs.readFileSync(f, "utf8"))
c.repos.push({ key: "s1", match: s, profile: "sp", pm: "npm", root: {}, workspace: {} }, { key: "f1", match: full, profile: "fp", pm: "npm", root: {}, workspace: {} })
fs.writeFileSync(f, JSON.stringify(c))' "$HARNESS_HOME/gate/config.json" "$S" "$F"
mkdir -p "$S/sub" "$T/none"
while IFS='|' read -r from c; do
    dir="$T/none"; [ "$from" = full ] && dir="$F"; [ "$from" = silent ] && dir="$S"
    expect "folder: from $from: $c -> deny" deny "$dir" "$c -m 'Ticket 05'" 'Ticket 05'
done <<CASES
none|cd "\$HOME/s" && git commit
none|cd "\${HOME}/s" && git commit
none|cd ~/s && git commit
none|git -C ~/s commit
none|git -C "\$HOME/s" commit
none|W=$S; git -C "\$W" commit
none|W=$S; cd "\$W/sub" && git commit
none|W=~/s && cd \$W && git commit
none|pushd ~/s && git commit
none|pushd ~/s >/dev/null; pushd ~/f; popd; git commit
none|cd ~/s && cd ~/f && cd - && git commit
none|cd ~ && cd s && git commit
none|cd ~/s && cd "\$PWD/sub" && git commit
none|cd -- ~/s && git commit
none|cd -P ~/s && git commit
none|git -C ~ -C s commit
silent|(cd ~/f && git status); git commit
silent|(cd ~/f; ls); git commit --amend
silent|cd ~/f | cat; git commit
silent|cd ~/f |& cat; git commit
silent|cd ~/f & git commit
silent|echo x | cd ~/f; git commit
full|cd "\$HOME/s/\$UNKNOWN_DIR" && git commit
full|git -C "\$HOME/s/\$UNKNOWN_DIR" commit
silent|cd "\$UNKNOWN_DIR" && git commit
silent|cd "\$(git rev-parse --show-toplevel)" && git commit
silent|git -C "\$UNKNOWN_DIR" commit
silent|cd ~nobody-here/x && git commit
silent|cd sub* && git commit
silent|cd ../made-by-this-command && git commit
silent|pushd +1; git commit
silent|cd -; git commit
silent|cd "\$UNKNOWN_DIR"; cd x; git commit
CASES
expect "folder: a cd inside ( … ) holds to its end -> deny" deny "$T/none" "(cd ~/s; (cd ~/f; ls); git commit -m 'Ticket 05')" 'Ticket 05'
expect "folder: a cd ends with its ( … ), also when the next one opens at once -> deny" deny "$S" "(cd ~/f; ls); (git commit -m 'Ticket 05')" 'Ticket 05'
expect "folder: a cd inside ( … ) into another project holds to its end -> allow" allow "$S" "(cd ~/f; (cd ~/s; ls); git commit -m 'Ticket 05')"
while IFS='|' read -r from c; do
    dir="$T/none"; [ "$from" = full ] && dir="$F"; [ "$from" = silent ] && dir="$S"
    expect "folder: from $from: $c -> allow" allow "$dir" "$c -m 'Ticket 05'"
done <<CASES
silent|cd ~/f && git commit
silent|cd "\$HOME/f" && git commit
silent|git -C ~/f commit
silent|W=$F; git -C "\$W" commit
silent|pushd ~/f; git commit
silent|cd "\$UNKNOWN_DIR"; cd ~/f && git commit
full|cd "\$UNKNOWN_DIR" && git commit
full|git -C "\$UNKNOWN_DIR" commit
full|(cd ~/s && git status); git commit
none|cd "\$UNKNOWN_DIR" && git commit
CASES
expect "folder: a clean commit in a folder that cannot be told -> allow" allow "$S" 'cd "$UNKNOWN_DIR" && git commit -m "Fix the button"'
# A folder the command makes as a repository of its own holds none of the changes of the Session's folder.
echo '// Ticket 05' >"$S/left.ts"
while IFS= read -r c; do
    expect "a trace in a file of the Session's folder: $c, a clean commit -> allow" allow "$S" "$c -m 'Fix the button'"
    expect "a trace in a file of the Session's folder: $c, a trace in the message -> deny" deny "$S" "$c -m 'Ticket 05'" 'Ticket 05'
done <<'CASES'
git worktree add ../w1 && cd ../w1 && git add -A && git commit
git worktree add -b fix/w .claude/w2 main && cd .claude/w2 && git add -A && git commit
git clone . ../w3 && git -C ../w3 add -A && git -C ../w3 commit
CASES
expect "a trace in a file of the Session's folder, a folder in it that is no repository of its own -> deny" deny "$S" "mkdir new && cd new && git add -A && git commit -m 'Fix the button'" 'left.ts'
expect "a trace in a file of the Session's folder, a folder that cannot be told -> deny" deny "$S" 'cd "$UNKNOWN_DIR" && git add -A && git commit -m "Fix the button"' 'name the folder literally'
rm -f "$S/left.ts"
# The merge rules read the folder by the same steps; Git Bash names a drive /c/….
if command -v cygpath >/dev/null 2>&1; then
    expect "folder: cd /c/… in Git Bash -> deny" deny "$T/none" "cd $(cygpath -u "$S") && git commit -m 'Ticket 05'" 'Ticket 05'
    expect "folder: git -C /c/… in Git Bash -> deny" deny "$T/none" "git -C $(cygpath -u "$S") commit -m 'Ticket 05'" 'Ticket 05'
fi
# From the folder above the repositories of a project, a folder that cannot be told counts as each of them.
mkdir -p "$T/above"; for r in one two; do git init -q -b main "$T/above/$r"; done
mkdir -p "$HARNESS_HOME/projects/sa"
printf '{"schema":2,"name":"sa","mode":"silent","attribution":"off","workflow":{"folder":"%s"},"tickets":{"root":".scratch/"}}\n' "$WF" >"$HARNESS_HOME/projects/sa/profile.json"
node -e 'const fs = require("fs"), [f, w] = process.argv.slice(1), c = JSON.parse(fs.readFileSync(f, "utf8"))
for (const r of ["one", "two"]) c.repos.push({ key: "sa-" + r, match: w + "/" + r, profile: "sa", pm: "npm", root: {}, workspace: {} })
fs.writeFileSync(f, JSON.stringify(c))' "$HARNESS_HOME/gate/config.json" "$T/above"
expect "folder: from above a project's repositories, a folder that cannot be told -> deny" deny "$T/above" "cd \"\$UNKNOWN_DIR\" && git commit -m 'Ticket 05'" 'Ticket 05'
[[ "$got" == *'name the folder literally'* ]] && ok "folder: the refusal says to name the folder literally" || bad "folder: the refusal does not say to name the folder: ${got:0:600}"
echo '// Ticket 05' >"$T/above/two/x.ts"; git -C "$T/above/two" add x.ts
expect "folder: from above, a trace in the index of the second repository -> deny" deny "$T/above" 'cd "$UNKNOWN_DIR" && git commit -m "Fix the button"' 'x.ts'
git -C "$T/above/two" rm -q --cached x.ts
expect "folder: from above, a trace in a file the commit does not take -> allow" allow "$T/above" 'cd "$UNKNOWN_DIR" && git commit -m "Fix the button"'
expect "folder: from above, a trace in a file the command adds -> deny" deny "$T/above" 'cd "$UNKNOWN_DIR" && git add -A && git commit -m "Fix the button"' 'x.ts'
rm -f "$T/above/two/x.ts"
# Twenty more repositories: a text is asked once for the project, and only a repository with changes is asked about them.
for n in $(seq 1 20); do git init -q -b main "$T/above/r$n"; done
node -e 'const fs = require("fs"), [f, w] = process.argv.slice(1), c = JSON.parse(fs.readFileSync(f, "utf8"))
for (let n = 1; n <= 20; n++) c.repos.push({ key: "sa-r" + n, match: w + "/r" + n, profile: "sa", pm: "npm", root: {}, workspace: {} })
fs.writeFileSync(f, JSON.stringify(c))' "$HARNESS_HOME/gate/config.json" "$T/above"
# starts <at most> <description> <folder> <command>: how many times the hook starts silent-check for a clean command
cat >"$T/count-check.cjs" <<'EOF'
require("node:fs").appendFileSync(process.env.COUNT_LOG, "x\n")
process.stdout.write("silent-check: clean (Silent mode)\n")
EOF
starts() {
    local n
    : >"$T/count.log"
    CLAUDE_SILENT_CHECK_BIN="$T/count-check.cjs" COUNT_LOG="$T/count.log" expect "$2 -> allow" allow "$3" "$4"
    n="$(grep -c x "$T/count.log")"
    [ "$n" -ge 1 ] && [ "$n" -le "$1" ] && ok "$2: $n check(s)" || bad "$2: $n checks, want 1 to $1"
}
CHAIN='git checkout -b fix/x && git add -A && git commit -m "Fix the button" && gh pr create --title "Fix" --body "It keeps its state" && gh pr comment 5 --body "Done"'
starts 2 "22 repositories, a commit in a folder that cannot be told" "$T/above" 'cd "$UNKNOWN_DIR" && git commit -m "Fix the button"'
starts 2 "22 repositories, a chain in a folder that cannot be told" "$T/above" "cd \"\$UNKNOWN_DIR\" && $CHAIN"
echo 'x' >"$T/above/r7/x.ts"
starts 3 "22 repositories, one with a change" "$T/above" "cd \"\$UNKNOWN_DIR\" && $CHAIN"
starts 1 "a chain in one folder" "$S" "$CHAIN"

# --- every spelling of a branch name and of a PR text ------------------------------------------------
while IFS= read -r c; do
    expect "spelling: $c -> deny" deny "$S" "$c" 'carries traces'
done <<'CASES'
gh -R o/r pr create --title Fix --body 'Ticket 05'
gh --repo o/r pr create --title Fix --body 'Ticket 05'
gh --repo=o/r pr create --title Fix --body 'Ticket 05'
gh pr -R o/r create --title Fix --body 'Ticket 05'
gh pr -Ro/r create --title Fix --body 'Ticket 05'
gh pr create -R o/r --title Fix --body 'Ticket 05'
gh pr new --title Fix --body 'Ticket 05'
gh pr create -t'Ticket 05' -b x
gh pr create -t='Ticket 05' -b x
gh pr create -b'Ticket 05' -t x
gh pr create -dt 'Ticket 05' -b x
gh pr create -db'Ticket 05' -t x
gh pr comment 5 -b'Ticket 05'
gh pr review 5 -cb 'Ticket 05'
gh pr review 5 --comment --body 'Ticket 05'
gh pr review 5 -ab'Ticket 05'
gh pr merge 5 -st 'Ticket 05'
gh pr merge 5 --subject 'Ticket 05'
gh pr close 5 -c 'Ticket 05'
gh pr close 5 --comment 'Ticket 05'
gh pr reopen 5 -c'Ticket 05'
gh pr edit 5 -t'Ticket 05'
git checkout -qb checkout-flow/05
git checkout -bcheckout-flow/05
git checkout -qB checkout-flow/05
git checkout --orphan=checkout-flow/05
git switch -qc checkout-flow/05
git switch -ccheckout-flow/05
git switch --create=checkout-flow/05
git switch --force-create checkout-flow/05
git worktree add -fb checkout-flow/05 ../w
CASES
while IFS= read -r c; do
    expect "spelling: $c -> allow" allow "$S" "$c"
done <<'CASES'
gh -R o/r pr create --title Fix --body 'The state is kept now'
gh -R o/r pr list --search 'Ticket 05'
gh pr view 5 --json title
gh pr create -t'Fix the button' -b'Keep the state' -l 'Ticket 05'
gh pr create -a 'Ticket 05' -t Fix -b Body
gh pr review 5 -a
git checkout -q main
git checkout -qb fix/button
git checkout -- checkout-flow/05
git switch -q main
git switch -qc fix/button
git log -b checkout-flow/05
CASES
# The repository the PR is in decides, as for gh api: by -R, by --repo and by the address of the PR.
git -C "$S" remote add origin git@github.com:acme/shop.git; git -C "$F" remote add origin https://github.com/acme/full.git
expect "spelling: from outside, -R names a Silent project -> deny" deny "$T/none" "gh -R acme/shop pr comment 3 --body 'Ticket 05'" 'Ticket 05'
expect "spelling: from outside, -R with a host -> deny" deny "$T/none" "gh pr comment 3 -R github.com/acme/shop --body 'Ticket 05'" 'Ticket 05'
expect "spelling: from outside, the address of the PR -> deny" deny "$T/none" "gh pr comment https://github.com/acme/shop/pull/3 --body 'Ticket 05'" 'Ticket 05'
expect "spelling: from the Silent project, -R names the Full one -> allow" allow "$S" "gh pr comment 3 -R acme/full --body 'Ticket 05'"
git -C "$S" remote remove origin; git -C "$F" remote remove origin

# --- a text file the same command writes ------------------------------------------------------------
# As for gh api: the guard reads the file before any part of the command runs.
SPLIT='Write the file in one command, then send it in the next one'
echo 'Fix the button' >"$T/old.md"
while IFS= read -r c; do
    c="${c//@N/$T/new.md}"; c="${c//@O/$T/old.md}"
    expect "written by the command: $c -> deny" deny "$S" "$c" "$SPLIT"
    expect "written by the command, a Full project: $c -> allow" allow "$F" "$c"
done <<'CASES'
echo 'Ticket 05' > @N; gh pr create --title x --body-file @N
echo 'Ticket 05' > @N && git commit -F @N
echo 'Ticket 05' > @O && git commit -F @O
printf 'Ticket %s' 05 > @O; git commit --file=@O
sed s/x/y/ d.ts > @N && gh pr edit 3 -F @N
sed s/x/y/ d.ts | tee @O; gh pr comment 3 --body-file @O
cp d.ts @O && git commit -F @O
node -e "require('fs').writeFileSync('@O', 'Ticket 05')"; git commit -F @O
python3 make.py --out=@O && git commit -F @O
cat d.ts > @O && gh pr review 3 -c -F @O
CASES
expect "written by the command: a relative name after a cd -> deny" deny "$S" 'cd sub && echo "Ticket 05" > m.md && git commit -F m.md' "$SPLIT"
expect "written by the command: git commit -F <(…) -> deny" deny "$S" 'git commit -F <(echo "Ticket 05")' 'could not be read'
expect "written by the command: a missing file no part of it writes -> deny, check the path" deny "$S" "git commit -F $T/no-such.md" 'Check the path'
while IFS= read -r c; do
    expect "written by the command: $c -> deny" deny "$S" "${c//@O/$T/old.md}" "$SPLIT"
done <<CASES
sed -i.bak s/x/y/ @O; git commit -F @O
sed -ni p @O; git commit -F @O
sed -n 'w @O' d.ts; git commit -F @O
sort -o @O d.ts; git commit -F @O
sort -uo @O d.ts; git commit -F @O
awk '{ print > "@O" }' d.ts; git commit -F @O
awk '{ print > FILENAME }' @O; git commit -F @O
cp sub/old.md $T/ && git commit -F @O
cp a.md b.md && cp d.ts @O && git commit -F @O
mv d.ts @O && git commit -F @O
python3 < d.ts > @O; git commit -F @O
CASES
# The usual way of an agent stays: a heredoc into the file, which the guard reads, then the commit.
CAT_HD="cat > $T/new.md <<'EOF'"
expect "written by the command: a clean heredoc into the file, then git commit -F -> allow" allow "$S" "$CAT_HD"$'\nFix the button\nEOF\n'"git commit -F $T/new.md"
expect "written by the command: a clean heredoc by tee, then gh pr create -> allow" allow "$S" "tee $T/old.md <<'EOF'"$'\nFix the button\nEOF\n'"gh pr create --title x --body-file $T/old.md"
expect "written by the command: a heredoc with a trace -> deny" deny "$S" "$CAT_HD"$'\nTicket 05\nEOF\n'"git commit -F $T/new.md" 'Ticket 05'
expect "written by the command: a heredoc, then another write of the file -> deny" deny "$S" "$CAT_HD"$'\nFix\nEOF\n'"echo 'Ticket 05' >> $T/new.md; git commit -F $T/new.md" "$SPLIT"
expect "written by the command: a heredoc through sed -> deny" deny "$S" "sed s/x/y/ > $T/old.md <<'EOF'"$'\nFix\nEOF\n'"git commit -F $T/old.md" "$SPLIT"
echo 'see HANDOFF' >"$T/traced.md"
expect "written by the command: a heredoc appended to a file with a trace -> deny" deny "$S" "cat >> $T/traced.md <<'EOF'"$'\nFix\nEOF\n'"git commit -F $T/traced.md" 'HANDOFF'
expect "written by the command: a clean heredoc appended to a file that is not there yet -> allow" allow "$S" "cat >> $T/new.md <<'EOF'"$'\nFix the button\nEOF\n'"git commit -F $T/new.md"
expect "written by the command: a heredoc with a trace appended to a file that is not there yet -> deny" deny "$S" "cat >> $T/new.md <<'EOF'"$'\nTicket 05\nEOF\n'"git commit -F $T/new.md" 'Ticket 05'
while IFS= read -r c; do
    expect "only read by the command: $c -> allow" allow "$S" "${c//@O/$T/old.md}"
done <<'CASES'
cat @O && git commit -F @O
wc -l @O; test -s @O && git commit -F @O
[ -f @O ] && git commit -F @O
git add d.ts && git commit -F @O
git diff --stat; git commit -F @O; rm -f @O
grep -c x @O; gh pr create --title Fix --body-file @O
sed -n 1,5p @O && git commit -F @O
sed s/x/y/ @O; git commit -F @O
awk 'length > 72' @O; git commit -F @O
sort @O | uniq -c; git commit -F @O
cp @O kept.md && git commit -F @O
cp @O sub/ && git commit -F @O
chmod 600 @O; git commit -F @O
while read -r l; do echo "$l"; done < @O; git commit -F @O
python3 lint.py < @O && git commit -F @O
silent-check --file @O && git commit -F @O
node ../harness/bin/silent-check --file @O; git commit -F @O
CASES
# A heredoc is the text of a PR also when the command gives no other one.
while IFS= read -r c; do
    for send in "cat > $T/new.md <<'EOF'"$'\n@\nEOF\n'"$c $T/new.md" "tee $T/old.md <<'EOF'"$'\n@\nEOF\n'"$c $T/old.md" "$c - <<'EOF'"$'\n@\nEOF'; do
        expect "heredoc: ${send//$'\n'/ | } with a trace -> deny" deny "$S" "${send/@/Ticket 05}" 'Ticket 05'
        expect "heredoc: ${send//$'\n'/ | } clean -> allow" allow "$S" "${send/@/Fix the button}"
    done
done <<'CASES'
gh pr comment 5 --body-file
gh pr edit 5 -F
gh pr review 5 --approve --body-file
gh pr create --title Fix --body-file
CASES
expect "heredoc into another file, a gh pr edit that sends no text -> allow" allow "$S" "cat > $T/note.md <<'EOF'"$'\nTicket 05\nEOF\n'"gh pr edit 5 --add-label ready"

# No block of a skill writes a file and sends it in one command, which the guard would refuse the agent that runs it.
# blocks.cjs <folder> <out>: the bash blocks that send a text file, one JSON string a line, `<name>` made a plain word.
cat >"$T/blocks.cjs" <<'EOF'
const fs = require("node:fs"), path = require("node:path")
const [, , root, out] = process.argv
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".md") ? [path.join(dir, e.name)] : []))
const lines = []
for (const f of ["skills", "agents"].flatMap((d) => files(path.join(root, d))))
    for (const [, block] of fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n").matchAll(/^[ \t]*```(?:bash|sh)\n([^]*?)^[ \t]*```/gm))
        if (/--body-file|--input|--file|commit .*-F|=@/.test(block))
            lines.push(JSON.stringify({ name: path.basename(f), command: block.replace(/<([A-Za-z][^<>\n]*)>/g, (_m, name) => name.replace(/[^\w/.-]+/g, "-")) }))
fs.writeFileSync(out, lines.join("\n") + "\n")
EOF
node "$T/blocks.cjs" "$HARNESS" "$T/blocks.jsonl"
blocks=0
while IFS= read -r line; do
    blocks=$((blocks + 1))
    got="$(printf '%s' "$line" | jq -c --arg d "$S" '{tool_name: "Bash", tool_input: {command: .command}, cwd: $d}' | node "$GUARD" | jq -r '.hookSpecificOutput.permissionDecisionReason // empty')"
    [[ "$got" != *"$SPLIT"* ]] && ok "a block of $(jq -r .name <<<"$line") sends no file it writes itself" || bad "a block of $(jq -r .name <<<"$line") writes a file and sends it: ${got:0:300}"
done <"$T/blocks.jsonl"
[ "$blocks" -ge 6 ] && ok "blocks of the skills that send a text file: $blocks" || bad "only $blocks blocks of the skills send a text file"

# --- the patterns of a case ---------------------------------------------------------------------------
expect "case: a commit in a pattern's commands is read -> deny" deny "$S" 'case "$1" in go) git commit -m "Ticket 05" ;; esac' 'Ticket 05'
while IFS= read -r c; do
    expect "case: $c -> deny" deny "$S" "$c" 'Ticket 05'
done <<'CASES'
for i in 1 2; do case $i in 1) ls;; esac done; git commit -m "Ticket 05"
if true; then case x in x) ls;; esac fi; git commit -m "Ticket 05"
f() { case $1 in a) ls;; esac }; git commit -m "Ticket 05"
if false; then case x in x) ls;; esac else git commit -m "Ticket 05"; fi
for i in 1; do for j in 1; do case x in x) ls;; esac done done; git commit -m "Ticket 05"
case x in x) case y in y) ls;; esac esac; git commit -m "Ticket 05"
for i in 1; do case x in x) if true; then case y in y) ls;; esac fi;; z) git commit -m "Ticket 05";; esac done
CASES
expect "case: a pattern after an inner esac done runs nothing -> allow" allow "$S" 'case x in a) for i in 1; do case y in y) ls;; esac done;; git) ls;; esac'
expect "case: a pattern named git runs nothing -> allow" allow "$S" 'case "$1" in git) ls ;; esac'
# A text of 40,000 brackets is judged too. The JSON comes from node: such a command is too long for an argument on Windows.
deep="$(node -e 'process.stdout.write(JSON.stringify({ tool_name: "Bash", tool_input: { command: "(".repeat(40000) + "git commit -m \"Ticket 05\"" }, cwd: process.argv[1] }))' "$S" | node "$GUARD")"
[[ "$deep" == *'Ticket 05'* && "$deep" == *'"deny"'* ]] && ok "a commit after 40,000 brackets -> deny" || bad "a commit after 40,000 brackets: want deny, got: ${deep:0:300}"
cp "$T/config.folders" "$HARNESS_HOME/gate/config.json"

# --- gh api: writes into PRs and issues, GraphQL mutations ----------------------------------------
# A reply, a review or a comment sent through `gh api` publishes text the same way `gh pr comment` does. The hook
# only reads the command: no gh runs here, and nothing is sent anywhere.
REPLY='gh api --method POST repos/o/r/pulls/7/comments/11/replies -f body='
expect "silent: gh api POST …/replies -f body=<epic>/03 -> deny" deny "$R" "${REPLY}'Done in checkout-flow/03'" 'checkout-flow/03'
[[ "$got" == *'gh api repos/o/r/pulls/7/comments/11/replies'* ]] && ok "gh api: the refusal names gh api <path>" \
    || bad "gh api: the refusal does not name gh api <path>: ${got:0:300}"
expect "silent: gh api POST …/replies with a clean body -> allow" allow "$R" "${REPLY}'The state is kept now.'"
expect "silent: gh api, implicit POST (-f, no --method) on issues/7/comments -> deny" deny "$R" \
    "gh api repos/o/r/issues/7/comments -f body='Follows ADR-0042'" 'ADR number'
printf 'Reply\n\nsee HANDOFF\n' >"$T/reply.md"
expect "silent: gh api -F body=@<file> with HANDOFF -> deny" deny "$R" "gh api repos/o/r/issues/7/comments -F body=@$T/reply.md" 'HANDOFF'
expect "silent: gh api --raw-field=body=… -> deny" deny "$R" "gh api repos/o/r/pulls/comments/12 -X PATCH --raw-field=body='Ticket 05 done'" 'Ticket 05'
expect "silent: gh api -X PATCH /repos/…/pulls/7 -f title=<epic>/05 (leading slash) -> deny" deny "$R" \
    "gh api -X PATCH /repos/o/r/pulls/7 -f title='checkout-flow/05: fix'" 'checkout-flow/05'
printf '{"event":"COMMENT","body":"Looks right.","comments":[{"path":"src/checkout-flow/a.ts","line":1,"body":"See Ticket 05"}]}\n' >"$T/review.json"
printf '{"event":"COMMENT","body":"Looks right.","comments":[{"path":"src/checkout-flow/a.ts","line":1,"body":"Keep the state here."}]}\n' >"$T/review-clean.json"
expect "silent: gh api POST …/reviews --input <payload>, a trace in comments[].body -> deny" deny "$R" \
    "gh api --method POST repos/o/r/pulls/7/reviews --input $T/review.json" 'Ticket 05'
# The file path a review comment sits on is not published text: an epic is often named after the code area it changes.
expect "silent: gh api --input <payload>, clean bodies, the epic name only in comments[].path -> allow" allow "$R" \
    "gh api --method POST repos/o/r/pulls/7/reviews --input $T/review-clean.json"
# gh sends POST when --input is given and no method is: the payload of such a write is checked too.
printf '{"body":"See Ticket 05"}\n' >"$T/p.json"
expect "silent: gh api, implicit POST (--input only, no -X) on issues/7/comments -> deny" deny "$R" \
    "gh api repos/o/r/issues/7/comments --input $T/p.json" 'Ticket 05'
expect "silent: gh api --input <a file that does not exist> -> deny with the reason" deny "$R" \
    "gh api --method POST repos/o/r/pulls/7/reviews --input $T/no-such-review.json" 'could not be read'
[[ "$got" == *'no-such-review.json'* && "$got" == *'`gh api repos/o/r/pulls/7/reviews` was not run'* ]] \
    && ok "gh api, unreadable --input: the refusal names the file and gh api <path>" || bad "gh api, unreadable --input: ${got:0:400}"
INPUT_HD=$'gh api --method POST repos/o/r/pulls/7/reviews --input - <<\'EOF\'\n{"event":"COMMENT","body":"Follows ADR-0042"}\nEOF'
expect "silent: gh api --input - from a heredoc -> deny" deny "$R" "$INPUT_HD" 'ADR-0042'
expect "silent: gh api graphql mutation with ADR-0042 in the body -> deny" deny "$R" \
    "gh api graphql -f query='mutation { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: \"T1\", body: \"Follows ADR-0042\"}) { comment { id } } }'" 'ADR-0042'
expect "silent: gh api graphql mutation, the text in a -f variable -> deny" deny "$R" \
    "gh api graphql -f query='mutation(\$b: String!) { addComment(input: {subjectId: \"I1\", body: \$b}) { clientMutationId } }' -f b='Ticket 05 done'" 'Ticket 05'

# Each write path the guard knows, one trace each: <description>|<command>.
while IFS='|' read -r what c; do
    expect "silent: gh api $what -> deny" deny "$R" "$c" 'carries traces'
done <<'EOF'
a new PR (POST …/pulls)|gh api repos/o/r/pulls -f title='checkout-flow/05' -f head=fix -f base=main
a new issue (POST …/issues)|gh api repos/o/r/issues -f title='Ticket 05 follow-up'
a PR description (PATCH …/issues/7)|gh api -X PATCH repos/o/r/issues/7 -f body='see HANDOFF'
a line comment (POST …/pulls/7/comments)|gh api repos/o/r/pulls/7/comments -f body='Ticket 05' -f path=a.ts -F line=3
an issue comment edit (PATCH …/issues/comments/12)|gh api -X PATCH repos/o/r/issues/comments/12 -f body='Ticket 05'
a review edit (PUT …/reviews/99)|gh api -X PUT repos/o/r/pulls/7/reviews/99 -f body='Follows ADR-0042'
a review submission (POST …/reviews/99/events)|gh api -X POST repos/o/r/pulls/7/reviews/99/events -f event=COMMENT -f body='Follows ADR-0042'
a review dismissal, the message field (PUT …/reviews/99/dismissals)|gh api -X PUT repos/o/r/pulls/7/reviews/99/dismissals -f message='See ADR-0042'
a merge, the commit_message field (PUT …/pulls/7/merge)|gh api -X PUT repos/o/r/pulls/7/merge -f commit_message='Ticket 05'
the lower-case method -X put|gh api -X put repos/o/r/pulls/7/merge -f commit_title='Ticket 05'
-fbody= (a value glued to its flag)|gh api repos/o/r/issues/7/comments -fbody='Ticket 05'
-iX POST (a cluster of short flags)|gh api -iX POST repos/o/r/issues/7/comments -f body='Ticket 05'
a nested field comments[][body]|gh api repos/o/r/pulls/7/reviews -f event=COMMENT -f 'comments[][path]=a.ts' -f 'comments[][body]=Ticket 05'
by full URL with a host|gh api https://api.github.com/repos/o/r/issues/7/comments -f body='Ticket 05'
a path with a query string|gh api 'repos/o/r/issues/7/comments?per_page=1' -f body='Ticket 05'
a GraphQL mutation to GitHub Enterprise (…/api/graphql)|gh api https://ghe.example.com/api/graphql -f query='mutation { addComment(input: {subjectId: "I1", body: "Follows ADR-0042"}) { clientMutationId } }'
EOF
# GraphQL --input counts whole: the trace sits in a variable a REST payload would not look at.
printf '{"query":"mutation($id: ID!, $note: String!) { addComment(input: {subjectId: $id, body: $note}) { clientMutationId } }","variables":{"id":"I1","note":"Ticket 05"}}\n' >"$T/mutation.json"
expect "silent: gh api graphql --input <file>, a trace in a variable -> deny" deny "$R" "gh api graphql --input $T/mutation.json" 'Ticket 05'
expect "silent: gh api graphql --input <a file that does not exist> -> deny with the reason" deny "$R" "gh api graphql --input $T/no-such-mutation.json" 'could not be read'
# A byte order mark before a JSON payload: still JSON, so the epic name in comments[].path is not published text.
printf '\xef\xbb\xbf{"event":"COMMENT","body":"Looks right.","comments":[{"path":"src/checkout-flow/a.ts","line":1,"body":"Keep it."}]}\n' >"$T/review-bom.json"
expect "silent: gh api --input <payload with a byte order mark>, clean bodies -> allow" allow "$R" \
    "gh api --method POST repos/o/r/pulls/7/reviews --input $T/review-bom.json"
# -F body=@- publishes the heredoc as it is, also when it looks like JSON: only --input - is a payload.
FIELD_HD=$'gh api repos/o/r/issues/7/comments -F body=@- <<\'EOF\'\n{"path": "a.ts", "note": "Ticket 05"}\nEOF'
expect "silent: gh api -F body=@- with a JSON-looking heredoc -> deny on the whole text" deny "$R" "$FIELD_HD" 'Ticket 05'
INPUT_HD_CLEAN=$'gh api --method POST repos/o/r/pulls/7/reviews --input - <<\'EOF\'\n{"event":"COMMENT","body":"Looks right.","comments":[{"path":"src/checkout-flow/a.ts","line":1,"body":"Keep it."}]}\nEOF'
expect "silent: gh api --input - from a heredoc, clean bodies, the epic name only in comments[].path -> allow" allow "$R" "$INPUT_HD_CLEAN"
# A payload nested deeper than the call stack: the hook still answers, with the trace.
node -e 'const n = 20000; process.stdout.write("{\"body\":\"Ticket 05\",\"x\":" + "{\"a\":".repeat(n) + "1" + "}".repeat(n) + "}")' >"$T/review-deep.json"
expect "silent: gh api --input <a payload nested 20000 deep> -> deny with the trace" deny "$R" \
    "gh api --method POST repos/o/r/pulls/7/reviews --input $T/review-deep.json" 'Ticket 05'

# The project of a gh api write is the repository its endpoint names (repos/<owner>/<repo>/…), found among the
# registered checkouts by their remotes, not the directory the command runs in: from the common directory above a
# project's repositories, or from a folder outside the registry, the write still lands in that repository's PR.
# A second Silent profile with two repositories under one folder of their own (a workspace).
WS="$T/ws"; cp "$HARNESS_HOME/gate/config.json" "$T/config.saved"
for r in a b; do
    git init -q -b main "$WS/$r" && echo 'export const c = 3' >"$WS/$r/c.ts" && git -C "$WS/$r" add -A && git -C "$WS/$r" commit -q -m init
done
mkdir -p "$HARNESS_HOME/projects/sw"
printf '{"schema":2,"name":"sw","mode":"silent","attribution":"off","workflow":{"folder":"%s"},"tickets":{"root":".scratch/"}}\n' "$WF" \
    >"$HARNESS_HOME/projects/sw/profile.json"
node -e 'const fs = require("fs"), f = process.argv[1], c = JSON.parse(fs.readFileSync(f, "utf8"))
for (const r of ["a", "b"]) c.repos.push({ key: "sw-" + r, match: process.argv[2] + "/" + r, profile: "sw", pm: "npm", root: {}, workspace: {} })
fs.writeFileSync(f, JSON.stringify(c))' "$HARNESS_HOME/gate/config.json" "$WS"
git -C "$R" remote add origin git@github.com:acme/shop.git
git -C "$FR" remote add origin https://github.com/acme/full.git
git -C "$WS/a" remote add upstream https://github.com/Acme/WS-A.git
git -C "$WS/b" remote add origin ssh://git@github.com/acme/ws-b
# bin/profile prints a native path: C:\…\ws on Windows, where $WS is C:/…/ws (node_path above).
ws_got="$(node "$HARNESS/bin/profile" -C "$WS" --field _resolved.workspace)"
[ "${ws_got//\\//}" = "$WS" ] && ok "the folder above sw's repositories is its workspace" \
    || bad "the folder above sw's repositories is not its workspace: $(node "$HARNESS/bin/profile" -C "$WS" --json 2>&1 | head -c 300)"
expect "silent: gh api write from the workspace root, the endpoint names a repository of it -> deny" deny "$WS" \
    "gh api repos/acme/ws-a/issues/7/comments -f body='Ticket 05 done'" 'Ticket 05'
expect "silent: gh api write from the workspace root, an ssh:// remote without .git -> deny" deny "$WS" \
    "gh api -X PATCH repos/acme/ws-b/pulls/7 -f title='checkout-flow/05: fix'" 'checkout-flow/05'
expect "silent: gh api write from outside the registry into a Silent project's PR -> deny" deny "$HOME" \
    "gh api --method POST repos/acme/shop/pulls/7/comments/11/replies -f body='Done in checkout-flow/03'" 'checkout-flow/03'
expect "silent: gh api write from outside the registry, the owner in another letter case -> deny" deny "$HOME" \
    "gh api https://api.github.com/repos/ACME/Shop/issues/7/comments -f body='see HANDOFF'" 'HANDOFF'
expect "silent: gh api write from outside the registry, a clean body -> allow" allow "$HOME" \
    "gh api repos/acme/shop/issues/7/comments -f body='The state is kept now.'"
expect "full: gh api write from the Silent repository into the Full project's PR -> allow" allow "$R" \
    "gh api repos/acme/full/issues/7/comments -f body='Ticket 05 done'"
expect "silent: gh api write into a repository no checkout has -> checked from the directory, deny" deny "$R" \
    "gh api repos/acme/unknown/issues/7/comments -f body='Ticket 05 done'" 'Ticket 05'
# A write that names no repository the guard can resolve, sent from the workspace root: checked from every
# repository of the workspace's project.
GQL_ADD="gh api graphql -f query='mutation { addComment(input: {subjectId: \"PR_x\", body: \"Ticket 05 done\"}) { clientMutationId } }'"
expect "silent: gh api graphql mutation from the workspace root -> checked from its repositories, deny" deny "$WS" "$GQL_ADD" 'Ticket 05'
expect "silent: gh api write from the workspace root, a shell variable in the endpoint -> deny" deny "$WS" \
    "gh api \"repos/\$O/ws-a/issues/7/comments\" -f body='Ticket 05 done'" 'Ticket 05'
expect "silent: gh api graphql mutation from the workspace root, a clean body -> allow" allow "$WS" \
    "gh api graphql -f query='mutation { addComment(input: {subjectId: \"PR_x\", body: \"The state is kept now.\"}) { clientMutationId } }'"
# shortcut (guard.mjs): from a folder outside every registered project a GraphQL mutation names no repository the
# guard can find without a network call, so it goes through. Pinned here: when that changes, so does this case.
expect "silent: gh api graphql mutation from outside the registry -> allow (a known limit)" allow "$HOME" "$GQL_ADD"
cp "$T/config.saved" "$HARNESS_HOME/gate/config.json"
git -C "$R" remote remove origin; git -C "$FR" remote remove origin

# A file path as the shell of the command reads it.
mkdir -p "$HOME/r" "$T/tmpd/r" "$T/vars"
for d in "$HOME/r" "$T/tmpd/r" "$T/vars"; do cp "$T/review.json" "$d/review.json"; done
OLD_TMPDIR="${TMPDIR-}"; export TMPDIR="$T/tmpd"
POST='gh api --method POST repos/o/r/pulls/7/reviews --input'
expect "silent: gh api --input ~/<file> -> read from HOME, deny with the trace" deny "$R" "$POST ~/r/review.json" 'Ticket 05'
expect "silent: gh api --input \"\$HOME/<file>\" -> deny with the trace" deny "$R" "$POST \"\$HOME/r/review.json\"" 'Ticket 05'
expect "silent: gh api --input \"\${TMPDIR}/<file>\" -> deny with the trace" deny "$R" "$POST \"\${TMPDIR}/r/review.json\"" 'Ticket 05'
expect "silent: V=<dir>; gh api --input \$V/<file> -> deny with the trace" deny "$R" "V=$T/vars; $POST \"\$V/review.json\"" 'Ticket 05'
expect "silent: gh api --input \$UNKNOWN/<file> -> deny, the variable named" deny "$R" "$POST \"\$UNKNOWN_DIR/review.json\"" 'names a shell variable'
expect "silent: V=\$(mktemp -d); gh api --input \$V/<file> -> deny, the variable named" deny "$R" "V=\$(mktemp -d); $POST \$V/review.json" 'names a shell variable'
if [ -n "$OLD_TMPDIR" ]; then export TMPDIR="$OLD_TMPDIR"; else unset TMPDIR; fi
# Git Bash paths on Windows. A preloaded script makes process.platform win32 on every system, and the guard's
# temporary folder (TMPDIR on macOS and Linux, TEMP and TMP on Windows) is $T/wintmp.
mkdir -p "$T/wintmp/r" && cp "$T/review.json" "$T/wintmp/r/review.json"
printf 'Object.defineProperty(process, "platform", { value: "win32" })\n' >"$T/win32.cjs"
guard_win() { # <command> → the answer as guard prints it
    local out
    out="$(jq -n --arg c "$1" --arg d "$R" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' \
        | TMPDIR="$T/wintmp" TEMP="$T/wintmp" TMP="$T/wintmp" node --require "$T/win32.cjs" "$GUARD")"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
got="$(guard_win "$POST /tmp/r/review.json")"
[[ "$got" == deny*'Ticket 05'* ]] && ok "win32: gh api --input /tmp/<file> -> read from the temporary folder, deny with the trace" \
    || bad "win32: --input /tmp/<file>: ${got:0:400}"
got="$(guard_win "$POST /c/no-such-dir/review.json")"
[[ "$got" == deny*'could not be read'* && "$got" =~ C:[/\\]no-such-dir[/\\]review\.json ]] && ok "win32: gh api --input /c/<file> -> read as C:/<file>" \
    || bad "win32: --input /c/<file>: ${got:0:400}"

# Elsewhere /tmp and /c/ are plain paths: the Git Bash mapping is for Windows only. The payloads go into a folder of
# their own under the real /tmp, removed at the end.
case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) ;;
    *)
        RT="$(mktemp -d /tmp/guard-silent.XXXXXX)"
        cp "$T/review.json" "$RT/review.json" && cp "$T/review-clean.json" "$RT/review-clean.json"
        expect "not win32: gh api --input /tmp/<file> -> read from /tmp itself, deny with the trace" deny "$R" "$POST $RT/review.json" 'Ticket 05'
        expect "not win32: gh api --input /tmp/<clean payload> -> allow" allow "$R" "$POST $RT/review-clean.json"
        rm -rf "$RT"
        expect "not win32: gh api --input /c/<file> stays /c/" deny "$R" "$POST /c/no-such-dir/review.json" 'could not be read'
        [[ "$got" == *'/c/no-such-dir/review.json'* && ! "$got" =~ C:[/\\]no-such-dir ]] && ok "not win32: /c/<file> is not read as C:/<file>" \
            || bad "not win32: /c/<file>: ${got:0:400}"
        ;;
esac

# The Team reviewer's posting step, both lines in one command: the payload does not exist when the guard reads it.
WRITE_THEN_POST="node -e 'require(\"fs\").copyFileSync(process.argv[1], process.argv[2])' \"$T/review.json\" \"$T/payload-9.json\"
$POST \"$T/payload-9.json\"; echo \"EXIT=\$?\""
expect "silent: write the payload and post it in one command -> deny, telling to split it" deny "$R" "$WRITE_THEN_POST" 'Write the file in one command, then send it in the next one'
[[ "$got" != *'then run the same command again'* ]] && ok "write then post in one command: the refusal does not ask to run the same command again" \
    || bad "write then post in one command asks for the same command again: ${got:0:400}"
expect "silent: post a missing payload, then remove it -> deny, check the path" deny "$R" "$POST $T/payload-8.json && rm $T/payload-8.json" 'Check the path'
# The same when the payload already exists: the guard would read its old text, not the one the earlier part writes.
printf '{"body":"Looks right."}\n' >"$T/payload.json"
printf '{"body":"See Ticket 05"}\n' >"$T/draft.json"
COPY_THEN_POST="cp \"$T/draft.json\" \"$T/payload.json\" && gh api -X POST repos/o/r/issues/7/comments --input \"$T/payload.json\""
expect "silent: overwrite an existing clean payload and post it in one command -> deny, telling to split it" deny "$R" "$COPY_THEN_POST" \
    'Write the file in one command, then send it in the next one'
[[ "$got" == *'payload.json'* && "$got" != *'then run the same command again'* ]] && ok "overwrite then post: the refusal names the file, not a rerun" \
    || bad "overwrite then post: ${got:0:400}"
expect "silent: post an existing clean payload the command does not name earlier -> allow" allow "$R" \
    "echo start && gh api -X POST repos/o/r/issues/7/comments --input \"$T/payload.json\""
# "Earlier" counts from the gh api call that sends the file, not from the first gh api of the command.
COMMENTS='gh api -X POST repos/o/r/issues/7/comments --input'
expect "silent: a gh api read, then overwrite the payload, then post it -> deny" deny "$R" \
    "gh api repos/o/r/pulls/7 --jq .title >/dev/null && cp \"$T/draft.json\" \"$T/payload.json\" && $COMMENTS \"$T/payload.json\"" \
    'Write the file in one command, then send it in the next one'
expect "silent: post the payload, overwrite it, post it again -> deny" deny "$R" \
    "$COMMENTS \"$T/payload.json\" && cp \"$T/draft.json\" \"$T/payload.json\" && $COMMENTS \"$T/payload.json\"" \
    'Write the file in one command, then send it in the next one'
expect "silent: a gh api read, then write a missing payload, then post it -> deny, telling to split it" deny "$R" \
    "gh api repos/o/r/pulls/7 --jq .title >/dev/null && cp \"$T/draft.json\" \"$T/payload-7.json\" && $COMMENTS \"$T/payload-7.json\"" \
    'Write the file in one command, then send it in the next one'
expect "silent: a gh api read that names no file, then post an existing payload -> allow" allow "$R" \
    "gh api repos/o/r/pulls/7 --jq .title && $COMMENTS \"$T/payload.json\""
# The same file under another spelling: ./<name> against <name>, a relative path against the absolute one, a quoted part.
printf '{"body":"Looks right."}\n' >"$R/payload-144.json"
expect "silent: overwrite ./<payload>, post it by its absolute path -> deny" deny "$R" \
    "cp \"$T/draft.json\" ./payload-144.json && $COMMENTS \"$R/payload-144.json\"" 'Write the file in one command, then send it in the next one'
expect "silent: overwrite <payload> by its absolute path, post ./<payload> -> deny" deny "$R" \
    "cp \"$T/draft.json\" \"$R/payload-144.json\" && $COMMENTS ./payload-144.json" 'Write the file in one command, then send it in the next one'
expect "silent: overwrite \"pay\"load.json (a quoted part), post payload.json -> deny" deny "$R" \
    "cp \"$T/draft.json\" \"$T/pay\"load.json && $COMMENTS \"$T/payload.json\"" 'Write the file in one command, then send it in the next one'
expect "silent: write the payload by a redirect, then post it -> deny" deny "$R" \
    "cat \"$T/draft.json\" > ./payload-144.json && $COMMENTS payload-144.json" 'Write the file in one command, then send it in the next one'
rm -f "$R/payload-144.json"

# --- Full project, attribution on: everything passes as before -------------------------------
for c in 'git commit -m "Fix the button, Ticket 05"' 'git switch -c checkout-flow/05' 'gh pr create --title "x" --body "Follows ADR-0042"' \
         $'git commit -m "Fix" -m "Co-Authored-By: Claude Opus <noreply@anthropic.com>"' "$HD" 'git branch checkout-flow'; do
    expect "full: ${c%%$'\n'*} -> allow" allow "$FR" "$c"
done
full_api() { expect "full: gh api $1 -> allow" allow "$FR" "$2"; }
full_api "POST …/replies with <epic>/03" "${REPLY}'Done in checkout-flow/03'"
full_api "implicit POST …/issues/7/comments with ADR-0042" "gh api repos/o/r/issues/7/comments -f body='Follows ADR-0042'"
full_api "POST …/reviews --input <payload with Ticket 05>" "gh api --method POST repos/o/r/pulls/7/reviews --input $T/review.json"
full_api "POST …/reviews --input <a file that does not exist>" "gh api --method POST repos/o/r/pulls/7/reviews --input $T/no-such-review.json"
full_api "write the payload and post it in one command" "$WRITE_THEN_POST"
full_api "overwrite an existing payload and post it in one command" "$COPY_THEN_POST"
full_api "graphql mutation with ADR-0042" "gh api graphql -f query='mutation { addComment(input: {subjectId: \"I1\", body: \"Follows ADR-0042\"}) { clientMutationId } }'"
expect "full: git reset --hard is still refused" deny "$FR" 'git reset --hard' 'reset --hard'
expect "full: a pipe that eats the exit code is still refused" deny "$FR" 'pnpm test | tail -5' 'pipe eats the exit code'
expect "silent: git reset --hard is refused by section 1 first" deny "$R" 'git reset --hard' 'reset --hard'
# Section 1 beyond `reset --hard`: a combined short-flag cluster with `f` deletes untracked files for good,
# and `stash pop` may take an entry another worktree pushed onto the shared stack.
expect "full: git clean -df (force inside a short-flag cluster) is refused" deny "$FR" 'git clean -df' 'force flag'
expect "full: git stash pop is refused (the stack is shared)" deny "$FR" 'git stash pop' "someone else's entry"
# Section 1 reads the words of the shared lexer: the forms an agent writes around the same git command are refused too.
wipes() { expect "section 1: $1 -> deny" deny "$FR" "$1" "$2"; }
keeps() { expect "section 1: $1 -> allow" allow "$FR" "$1"; }
for c in '(cd x && git reset --hard)' 'env A=1 git reset --hard' 'if true; then git reset --hard; fi' \
         'git --no-pager reset --hard' 'bash -c "git reset --hard"' "zsh -lc 'cd x && git reset --hard'" 'eval "git reset --hard"' \
         'git -C "/a b" reset --hard' 'git -c core.pager=cat -C /p reset --hard HEAD~1' 'git --git-dir /p/.git --work-tree /p reset --hard' \
         'git fetch && git reset --hard origin/main 2>&1 | tail -n 3' 'timeout -s KILL 5 git reset --hard' \
         'for d in a b; do git -C "$d" reset --hard; done' 'echo "$(git reset --hard)"' \
         'git reset -q --hard' 'git reset HEAD~1 --hard' '/usr/bin/git reset --hard' 'git.exe reset --hard' 'git --namespace x reset --hard' \
         "ssh pc 'cd /repo && git fetch && git reset --hard origin/main'" 'ssh host "cd x && git reset --hard"' \
         "docker exec app sh -c 'git fetch && git reset --hard origin/main'" "podman exec app sh -c 'cd x; git reset --hard'" \
         'pwsh -c "cd x; git reset --hard; ls"' 'powershell -Command "cd x; git reset --hard"' 'cmd /c "cd x && git reset --hard && dir"' \
         'env -u X git reset --hard' 'cmd /c git reset --hard' 'cmd.exe /d /C git -C x reset --hard' 'cmd //c git reset --hard' \
         'env -u X cmd /c env -u Y git reset --hard' 'sudo git reset --hard' 'pwsh -NoProfile -Command git reset --hard' \
         'pwsh -Command "git reset --hard" -File x.ps1' 'powershell "cd x; git reset --hard"' 'pwsh -File "$X" -Command "git reset --hard"' \
         "wsl bash -lc 'cd x && git reset --hard'" "fish -c 'cd x; git reset --hard'" \
         $'cat > n.md <<\'END-MD\'\ndon\'t\nEND-MD\ngit reset --hard' $'cat > n.md <<\\EOF\ndon\'t\nEOF\ngit reset --hard'; do
    wipes "$c" 'reset --hard'
done
for c in 'git checkout .' 'git checkout HEAD -- .' 'git checkout -- "."' 'git checkout -- :/' 'git checkout -- :/.' 'git restore :/' \
         'git restore --staged --worktree .' 'git restore -SW .' 'git restore -W --staged .' 'git restore -sSTABLE .' \
         'git restore -qSW .' 'git restore --staged --work .' 'git checkout ./' 'git checkout -- *' 'git restore . src'; do
    wipes "$c" 'over the whole tree'
done
for c in 'git checkout -f' 'git checkout -f main' 'git checkout main -f' 'git checkout --force main' 'git checkout -qf main' \
         'git checkout -fq main' 'git checkout -fb fix/x' 'git checkout -f -b fix/x' 'git switch -f main' 'git switch --force main' \
         'git switch --discard-changes main' 'git switch -qf -' 'cd x && git -C "/a b" switch -f main'; do
    wipes "$c" 'with force throws away uncommitted edits'
done
for c in 'git clean --force' 'git clean -d -f'; do wipes "$c" 'force flag'; done
for c in 'git stash clear' 'git stash drop' '(cd x && git stash pop)'; do wipes "$c" "someone else's entry"; done
for c in 'git stash' 'git stash -u' 'git stash save wip' 'git stash push' 'git stash push -u' 'git stash push -- src/main.ts' \
         'git stash --include-untracked' 'git stash -k' 'git stash --keep-index' 'git stash -a' 'git stash --all'; do
    wipes "$c" 'unnamed entry'
done
# What is safe stays allowed: a named stash and reading the stack, taking files off the index, one path, a soft reset,
# a dry run, and text that only mentions a refused command.
for c in 'git stash push -m "tag"' 'git stash push -u -m "tag"' 'git stash push -um tag' 'git stash push --message=tag -- src/a.ts' \
         'git stash push --include-untracked --message tag' 'git stash list --format="%H %gs"' 'git stash apply abc123' \
         'git restore --staged .' 'git restore -S .' 'git restore -qS .' 'git restore --staged --source=HEAD~1 :/' 'git restore --staged src/a.ts' \
         'git restore src/a.ts' 'git checkout -- src/a.ts' 'git checkout HEAD -- "*.md"' 'git reset' 'git reset --soft HEAD~1' \
         'git checkout main' 'git switch main' 'git switch -' 'git checkout -b fix/x' 'git checkout -bfix/x' 'git checkout -qbfix/x' \
         'git checkout -B fix/x' 'git switch -c fix/x' 'git switch -cfix/x' 'git switch -C fix/x' 'git switch --force-create fix/x' \
         'git checkout fix-f' 'git checkout --conflict=diff3 main' 'git switch -m main' 'git checkout main -- -f' \
         'git commit -m "git checkout -f main is refused"' \
         'git reset HEAD -- .' 'git clean -nd' 'git add . && git status' '(cd x && git status)' \
         'if true; then git status; fi' 'bash -c "git status"' 'git -C "/a b" status' \
         'git commit -m "x; git stash pop is refused"' "git commit -m 'why: && git reset --hard && loses edits'" 'git commit -m "says \`git stash pop\` is refused"' \
         'git log --grep "a; git stash pop; b"' 'node -e "// x; git checkout . ; y"' 'echo "a; git reset --hard; b"' 'rg -n "git stash clear" docs' \
         'git status # then; git stash pop' $'cat > n.md <<\'EOF\'\ngit reset --hard\ngit stash clear\nEOF' \
         $'cat > n.md <<\'END-MD\'\ngit reset --hard\nEND-MD' 'ssh pc "git status && git log -3"' \
         'cmd /c git status' 'cmd /c git reset --soft HEAD~1' 'cmd /c echo git reset --hard' \
         'pwsh -File x.ps1 -Command "git reset --hard"' 'env -u X powershell.exe -NoProfile -File x.ps1 "cd x; git stash pop"' \
         'pwsh -NoProfile -Command git status' 'pwsh -Command echo git reset --hard' \
         "docker exec app sh -c 'git fetch && git status'" "ssh pc \"cd x && git commit -m 'a; git stash pop; b'\""; do
    keeps "$c"
done
expect "outside any project: a commit with Ticket 05 -> allow" allow "$T" 'git commit -m "Ticket 05"'

# --- the profile does not set `attribution`: off in Silent mode, on in Full mode ----------------
# The guard asks bin/silent-check, which reads the value bin/profile resolved. The commit line is the one a
# Silent project carried on 2026-10-12 (lower-case "Co-authored-by"); the PR line comes with and without the link.
# The reason of a refusal is told apart by `Claude attribution "` — the label bin/silent-check puts before what
# it found; the words "Claude attribution" alone stand in the constant text of every refusal.
SPP="$HARNESS_HOME/projects/sp/profile.json"; FPP="$HARNESS_HOME/projects/fp/profile.json"
cp "$SPP" "$T/sp-profile.json"; cp "$FPP" "$T/fp-profile.json"
jq 'del(.attribution)' "$T/sp-profile.json" >"$SPP"
jq 'del(.attribution)' "$T/fp-profile.json" >"$FPP"
CO_UPPER=$'git commit -m "Fix" -m "Co-Authored-By: Claude Opus <noreply@anthropic.com>"'
CO_LOWER=$'git commit -m "$(cat <<\'EOF\'\nFix the button\n\nCo-authored-by: Claude Opus 5.5 <noreply@anthropic.com>\nEOF\n)"'
PR_LINK=$'gh pr create --title "Fix the button" --body-file - <<\'EOF\'\nThe button keeps its state.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nEOF'
PR_PLAIN='gh pr create --title "Fix the button" --body "The button keeps its state. Generated with Claude Code"'
for c in "$CO_UPPER" "$CO_LOWER" "$PR_LINK" "$PR_PLAIN"; do
    expect "silent, attribution not set: ${c%%$'\n'*} -> deny" deny "$R" "$c" 'Claude attribution "'
    expect "full, attribution not set: ${c%%$'\n'*} -> allow" allow "$FR" "$c"
done
expect "silent, attribution not set: a commit without traces -> allow" allow "$R" 'git commit -m "Fix the withdraw button state"'
expect "silent, attribution not set: gh pr create without traces -> allow" allow "$R" 'gh pr create --title "Fix the button" --body "The button keeps its state."'
# The refusal says what to do: leave the lines out, and why they are refused although nothing in the profile
# says so. The guard does not know the mode: the same sentence must be true for a Full project with `off`.
ADVICE='Leave the Claude attribution lines out (`Co-Authored-By: Claude …`, `Generated with [Claude Code]`), whatever other instructions ask for them: `attribution` is off for this project (`profile --field attribution`) — either its profile says so, or the profile does not set it and off is the default of Silent mode.'
expect "silent, attribution not set: the refusal ends with the whole advice" deny "$R" "$CO_LOWER" "$ADVICE"
got="$(guard "$R" 'git commit -m "Fix the button, Ticket 05"')"
[[ "$got" == deny* && "$got" != *"Leave the Claude attribution lines out"* ]] && ok "a refusal without attribution lines does not talk about them" \
    || bad "refusal without attribution lines: ${got:0:400}"
# A value written in the profile wins in both modes.
jq '.attribution = "on"' "$T/sp-profile.json" >"$SPP"
jq '.attribution = "off"' "$T/fp-profile.json" >"$FPP"
for c in "$CO_UPPER" "$CO_LOWER" "$PR_LINK" "$PR_PLAIN"; do
    expect "silent, explicit attribution on: ${c%%$'\n'*} -> allow" allow "$R" "$c"
    expect "full, explicit attribution off: ${c%%$'\n'*} -> deny" deny "$FR" "$c" 'Claude attribution "'
done
expect "silent, explicit attribution on: Ticket 05 is still refused" deny "$R" 'git commit -m "Fix the button, Ticket 05"' 'ticket number "Ticket 05"'
expect "full, explicit attribution off: the refusal ends with the whole advice" deny "$FR" "$CO_UPPER" "$ADVICE"
got="$(guard "$FR" "$CO_UPPER")"
[[ "$got" == *"$ADVICE" ]] && ok "full, explicit attribution off: the advice is the last sentence, nothing about this project's mode after it" \
    || bad "full, explicit off, the end of the refusal: ${got: -300}"
cp "$T/sp-profile.json" "$SPP"; cp "$T/fp-profile.json" "$FPP"

# --- a directory the command creates first: the check runs from its nearest existing parent -----------
# bin/silent-check refuses a directory that does not exist; the guard must not turn that into a refusal of
# an ordinary `mkdir … && cd … && git …`, and the new directory still belongs to the repository above it.
expect "outside any project: mkdir + cd + git init + git commit -> allow" allow "$T" \
    "mkdir -p $T/fresh/new && cd $T/fresh/new && git init -q && git commit -m init"
expect "silent: a branch created from a new subdirectory of the repository is still checked -> deny" deny "$T" \
    "mkdir -p $R/sub/new && cd $R/sub/new && git checkout -b checkout-flow/05" 'carries traces'

# --- a repository of the Silent project with no commits yet --------------------------------------
# `git add -A && git commit` asks for `--diff HEAD`, and there is no HEAD: the check compares with the empty
# tree instead of failing, so the first commit is not refused for good.
expect "silent, no commits yet: git add -A && git commit, nothing to find -> allow" allow "$NR" 'git add -A && git commit -m init'
echo 'Follows ADR-0042' >"$NR/notes.md"; git -C "$NR" add notes.md
expect "silent, no commits yet: git add -A && git commit with a staged trace -> deny with the trace" deny "$NR" \
    'git add -A && git commit -m init' 'ADR-0042'
got="$(guard "$NR" 'git add -A && git commit -m init')"
[[ "$got" == *"carries traces"* ]] && ok "silent, no commits yet: the refusal is about traces, not a failed check" || bad "silent, no commits yet: ${got:0:300}"
# The index is clean and the trace is only in the working tree: only the comparison with the empty tree sees it.
git -C "$NR" rm -q --cached notes.md && rm "$NR/notes.md" && git -C "$NR" add b.ts && echo '// Follows ADR-0042' >>"$NR/b.ts"
expect "silent, no commits yet: git commit -a, the trace only in the working tree -> deny with the trace" deny "$NR" \
    'git commit -am init' 'ADR-0042'

# --- the real check with a broken profile.json: the one failure that lets the command through ----------
printf '{"schema":2,' >"$SPP"
expect "silent, the real check, profile.json broken -> allow" allow "$R" 'git commit -m "Fix the button, Ticket 05"'
cp "$T/sp-profile.json" "$SPP"

# --- the check does not answer in time, fails or answers an unknown code ---------------------------
# A stand-in for bin/silent-check (CLAUDE_SILENT_CHECK_BIN): each call appends a line to $STUB_LOG and takes
# the next step of $STUB_PLAN (the last step repeats): `sleep` — hangs until the guard stops it; `traces` —
# exit 1 with a finding; `profile` / `root` — exit 2 with the reason bin/silent-check gives when the profile or
# the tickets root is not read; `kill` — killed by a signal; `many` — exit 1 with 120 findings; `slow` — exit 0
# after 1 s; a number — that exit code, nothing printed.
# One try lasts $TRY_MS here. Where only timeouts happen, 0.5 s is enough: the stand-in that hangs sleeps far
# longer than any try, and each such try is waited out in full. Such a case checks only what the guard prints,
# never the stand-in's log, so its result does not depend on how fast the stand-in starts. Where a stand-in must answer inside a try, a try lasts 5 s, so a node start on a loaded machine never
# runs out of it; where a timeout comes first and the retry must answer, 3 s (each case waits out one try or
# two). The default try is checked once, at the end of the section.
STUB="$T/silent-check-stub.cjs"
cat >"$STUB" <<'EOF'
const fs = require("node:fs")
const log = process.env.STUB_LOG
const n = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0
fs.appendFileSync(log, `call ${Date.now()}\n`)
const plan = (process.env.STUB_PLAN || "0").split(",")
const step = plan[Math.min(n, plan.length - 1)]
if (step === "sleep") {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000)
    process.exit(0)
}
if (step === "slow") {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
    process.exit(0)
}
if (step === "traces") {
    process.stdout.write('stdin:1: ticket number "Ticket 05"\n')
    process.exit(1)
}
if (step === "profile") {
    process.stderr.write("silent-check: profile not read (exit 1): profile.json: unexpected end of JSON input\n")
    process.exit(2)
}
if (step === "root") {
    process.stderr.write("silent-check: tickets root not read (exit 1): ticket: no tickets root\n")
    process.exit(2)
}
if (step === "kill") process.kill(process.pid, "SIGKILL")
if (step === "many") {
    for (let i = 1; i <= 120; i++) process.stdout.write(`stdin:${i}: marker "item ${i}"\n`)
    process.exit(1)
}
process.exit(Number(step))
EOF
TRY_MS=500
# The time in ms. Bash 5 has the clock built in (EPOCHREALTIME, in seconds with a dot under LANG=C.UTF-8); an
# older bash asks node, whose start (up to seconds on a loaded Windows runner) then counts in what is measured.
now_ms() {
    if [[ "${EPOCHREALTIME:-}" =~ ^([0-9]+)[.,]([0-9]{3}) ]]; then echo "${BASH_REMATCH[1]}${BASH_REMATCH[2]}"
    else node -e 'process.stdout.write(String(Date.now()))'; fi
}
# guard, with the time its answer began (now_ms) on a line before the answer: the moment the hook decided, before its
# node exits and before jq reads the answer. An answer of allow is empty, so its time is the hook's exit; `$(…)` then
# drops the newline after the time, and no line after it means allow.
guard_timed() {
    local out at
    out="$(jq -n --arg c "$2" --arg d "$1" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' | node "$GUARD" |
        { IFS= read -r -n 1 c; now_ms; echo; printf '%s' "$c"; cat; })"
    at="${out%%$'\n'*}"
    if [[ "$out" == *$'\n'* ]]; then out="${out#*$'\n'}"; else out=""; fi
    echo "$at"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
# When the stand-in was first called, in ms (the line `call <ms>` it writes), else $1.
first_call_ms() { local at; at="$(awk 'NR == 1 { print $2 }' "$STUB_LOG" 2>/dev/null)"; [[ "$at" =~ ^[0-9]+$ ]] && echo "$at" || echo "$1"; }
calls() { [ -f "$STUB_LOG" ] && grep -c . "$STUB_LOG" || echo 0; }
use_stub() { # <plan>
    export STUB_LOG="$T/stub-$RANDOM-$RANDOM.log" STUB_PLAN="$1" CLAUDE_SILENT_CHECK_BIN="$STUB" CLAUDE_SILENT_CHECK_TIMEOUT_MS="$TRY_MS"
}
no_stub() { unset STUB_LOG STUB_PLAN CLAUDE_SILENT_CHECK_BIN CLAUDE_SILENT_CHECK_TIMEOUT_MS; }
# stub <plan> <description> <allow|deny> <command> [substring of the reason] [calls wanted]
stub() {
    use_stub "$1"
    expect "$2" "$3" "$R" "$4" "${5:-}"
    if [ -n "${6:-}" ]; then
        local n; n="$(calls)"
        [ "$n" = "$6" ] && ok "$2: silent-check called $6 time(s)" || bad "$2: silent-check called $n time(s), want $6"
    fi
    no_stub
}
CLEAN='git commit -m "Fix the withdraw button state"'
# The tries are counted from the refusal, which names the length of each try, not from the stand-in's log: a
# stand-in that starts slower than a 0.5 s try is killed before it writes its log line.
stub sleep "timeout twice -> deny with the reason" deny "$CLEAN" 'did not finish'
TRY_S="$((TRY_MS / 1000)).$((TRY_MS % 1000 / 100)) s"
# The two tries share one budget of two tries (guard.mjs): the second gets what is left of it, a full try on a quiet
# machine, less when killing the first and starting the second took longer (0.4 s under the load of the whole suite;
# under 50 ms it prints as 0 s).
[[ "$got" == *"did not finish in $TRY_S and then 0."[0-5]" s,"* || "$got" == *"did not finish in $TRY_S and then 0 s,"* ]] && ok "timeout twice: the refusal names a try of $TRY_S, then the rest of the budget" \
    || bad "timeout twice: the refusal does not name a try of $TRY_S, then the rest of the budget: ${got:0:400}"
for want in '`git commit` was not run' 'Run the same command again' 'silent-check -C '; do
    [[ "$got" == *"$want"* ]] && ok "timeout twice: the refusal says: $want" || bad "timeout twice: no \"$want\" in: ${got:0:400}"
done
[[ "$got" != *"carries traces of the workflow"* ]] && ok "timeout twice: the refusal does not claim traces" || bad "timeout twice claims traces: ${got:0:300}"
TRY_MS=5000
# The budget is shared, not a try each: the first of two checks answers after 1 s and its node start, so the tries of
# the second add up to at most the 9 s left (9.1 s with the rounding of each to tenths), where a full try each would
# print 5 s and then 5 s. On a busy machine the first check takes longer and the second gets less, one try, or none
# ("in the time left"). The refusal is about the second check, `git commit`.
stub slow,sleep "two checks, the first takes 1 s -> the second gets what is left" deny "git -C $FR checkout -b fix/x && git commit -m 'Fix y'" '`git commit` was not run'
left_ok=0
if [[ "$got" == *"did not finish in the time left,"* ]]; then
    left_ok=1
elif [[ "$got" =~ did\ not\ finish\ in\ ([0-9]+)(\.([0-9]))?\ s(\ and\ then\ ([0-9]+)(\.([0-9]))?\ s)?, ]]; then
    tenths=$((BASH_REMATCH[1] * 10 + ${BASH_REMATCH[3]:-0} + ${BASH_REMATCH[5]:-0} * 10 + ${BASH_REMATCH[7]:-0}))
    [ "$tenths" -le 91 ] && left_ok=1
fi
[ "$left_ok" = 1 ] && ok "two checks, the first takes 1 s: the second gets only the rest of the budget" \
    || bad "two checks, the first takes 1 s: the tries of the second add up to more than the rest: ${got:0:400}"
stub profile "exit 2, the profile is not read -> allow, as before" allow "$CLEAN" '' 1
stub root "exit 2, the tickets root is not read -> deny with the error" deny "$CLEAN" 'tickets root not read'
stub 3 "an unknown exit code -> deny with the reason" deny "$CLEAN" 'exit 3'
stub 3 "a failure on a PR text: the refusal names gh pr create" deny 'gh pr create --title "Fix" --body "Keeps state"' '`gh pr create` was not run'
stub 1 "exit 1 with nothing found printed (a crash) -> deny as a failure, not as traces" deny "$CLEAN" 'failed (exit 1)'
# The stand-in exits without reading its stdin. A text larger than a pipe buffer cannot be written in full, so
# the write gets EPIPE every time, not only when the exit wins a race with a small write; the exit code is
# still the verdict.
node -e 'process.stdout.write("Fix the withdraw button state.\n".repeat(32768))' >"$T/big-msg.txt"
BIG="git commit -F $T/big-msg.txt"
stub 3 "a text the check does not read, unknown exit code -> deny with exit 3, not EPIPE" deny "$BIG" 'failed (exit 3)'
[[ "$got" != *EPIPE* && "$got" != *"(EOF"* ]] && ok "a text the check does not read: the refusal names neither EPIPE nor EOF" \
    || bad "a text the check does not read names the write error: ${got:0:300}"
stub 0 "a text the check does not read, exit 0 -> allow" allow "$BIG" '' 1
# The same write error as each platform reports it, on every platform: EPIPE on macOS and Linux, EOF on Windows
# (libuv's name for ERROR_BROKEN_PIPE). A preloaded script replaces spawnSync in the guard's process, for the
# silent-check call only, with a result of FAKE_SPAWN="<error code>:<exit code>|<signal>|null".
FAKE="$T/fake-spawn.cjs"
cat >"$FAKE" <<'EOF'
const cp = require("node:child_process")
const real = cp.spawnSync
cp.spawnSync = (cmd, args, opts) => {
    if (!Array.isArray(args) || args[0] !== process.env.CLAUDE_SILENT_CHECK_BIN) return real(cmd, args, opts)
    const [code, end] = process.env.FAKE_SPAWN.split(":")
    const status = /^\d+$/.test(end) ? Number(end) : null
    const signal = /^SIG/.test(end) ? end : null
    const error = Object.assign(new Error(`spawnSync ${cmd} ${code}`), { code, syscall: "spawnSync " + cmd })
    return { pid: 1, output: [null, "", ""], stdout: "", stderr: "", status, signal, error }
}
require("node:module").syncBuiltinESMExports()
EOF
fake() { # <error code>:<end> <description> <allow|deny> [substring of the reason]
    got="$(jq -n --arg c "$CLEAN" --arg d "$R" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' \
        | CLAUDE_SILENT_CHECK_BIN="$STUB" FAKE_SPAWN="$1" node --require "$FAKE" "$GUARD")"
    if [ -z "$got" ]; then got=allow; else got="deny: $(printf '%s' "$got" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
    if [[ "$got" == "$3"* ]] && { [ -z "${4:-}" ] || [[ "$got" == *"$4"* ]]; }; then ok "$2"
    else bad "$2: want $3${4:+ ($4)}, got: ${got:0:400}"; fi
}
fake EOF:0 "EOF (Windows) with exit 0 -> allow" allow
fake EOF:3 "EOF (Windows) with exit 3 -> deny with exit 3" deny 'failed (exit 3)'
fake EOF:SIGKILL "EOF (Windows) with a signal -> deny with the signal" deny 'signal SIGKILL'
fake EOF:null "EOF with no exit code and no signal -> deny with the error" deny 'failed (EOF: '
fake EPIPE:0 "EPIPE (macOS, Linux) with exit 0 -> allow" allow
fake EPIPE:null "EPIPE with no exit code and no signal -> deny with the error" deny 'failed (EPIPE: '
fake ENOENT:0 "another error with exit 0 -> deny with the error" deny 'failed (ENOENT: '
case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) stub kill "killed by a signal -> deny" deny "$CLEAN" 'was not run' ;; # no POSIX signals
    *)
        stub kill "killed by a signal -> deny with the signal" deny "$CLEAN" 'signal SIGKILL'
        stub kill "a text the check does not read, killed by a signal -> deny with the signal" deny "$BIG" 'signal SIGKILL'
        ;;
esac
stub 0 "exit 0 -> allow at once, one call" allow "$CLEAN" '' 1
stub many "120 findings -> the refusal shows 50 and counts the rest" deny "$CLEAN" '… 70 more lines'
[[ "$got" == *'"item 50"'* && "$got" != *'"item 51"'* ]] && ok "120 findings: lines after the 50th are left out" \
    || bad "120 findings: the cap does not hold: ${got: -300}"
export CLAUDE_SILENT_CHECK_BIN="$T/no-such-silent-check"
expect "silent-check does not exist -> deny with the reason" deny "$R" "$CLEAN" 'could not start'
unset CLAUDE_SILENT_CHECK_BIN

# gh api that only reads never asks the check: a stand-in that finds traces in anything would refuse it otherwise.
# A heredoc next to a read, and a field named body on a GET (gh sends it as a query parameter), are no text to publish.
stub traces "gh api POST …/replies asks the check" deny "${REPLY}'Done'" 'ticket number' 1
for c in $'gh api repos/o/r/pulls/7/comments >c.json && cat <<\'EOF\'\nnotes\nEOF' 'gh api /repos/o/r/pulls/7/comments --paginate --jq ".[].body"' \
         'gh api -X GET repos/o/r/issues/7/comments -f per_page=100 -f body=x' 'gh api --method DELETE repos/o/r/issues/comments/12' \
         'gh api -XGET repos/o/r/issues/7/comments -f body=x' 'gh api -iX GET repos/o/r/issues/7/comments -f body=x' \
         "gh api graphql -f query='query { repository(owner: \"o\", name: \"r\") { pullRequest(number: 7) { title } } }'"; do
    d="${c%%$'\n'*}"
    stub traces "gh api read: ${d:0:60}… -> allow, no check" allow "$c" '' 0
done

TRY_MS=3000
stub sleep,0 "timeout, then the retry answers 0 -> allow" allow "$CLEAN" '' 2
stub sleep,traces "timeout, then the retry finds traces -> deny with the traces" deny "$CLEAN" 'ticket number "Ticket 05"' 2
# Two checks in one command share the budget of two tries: the first check uses a try and its retry, the
# second gets only what is left of the budget, and no retry of its own.
use_stub sleep,0,sleep
# Counted from the stand-in's first start to the moment the hook's answer begins (guard_timed), not from before the
# hook to after it: the hook's own node start and exit and jq are not part of the budget. On a loaded Windows runner
# they took the 1.5 s to spare (FLAKY 4 times there, 2026-10-29). On the loaded PC the hook's exit and jq after the
# answer took up to 2.1 s, while the answer itself came 5.8-6.4 s after the first start (2026-10-30).
# The error this accepts: the hook's budget starts before it spawns the first stand-in (`deadline` in guard.mjs),
# and the stand-in writes its time only after its own node start, so that start drops out of what is measured too.
# A hook past its budget by less than one node start would pass. The fault this case is for, a second check with a
# try of its own, adds a whole try (3 s) and stays red. The limit is the same as before; a mutant in review was red
# by only 20-30 ms on the Mac, so a change here should be checked against one.
t0="$(now_ms)"; got="$(guard_timed "$R" 'git checkout -b fix/x && git commit -m "Fix y"')"
t1="${got%%$'\n'*}"; got="${got#*$'\n'}"
t0="$(first_call_ms "$t0")"; n="$(calls)"; no_stub
elapsed=$((t1 - t0))
[[ "$got" == deny*'`git commit` was not run'*"did not finish"* ]] && ok "two checks, one budget: the second check runs out of it -> deny" \
    || bad "two checks, one budget: ${got:0:300}"
[ "$n" = 3 ] && ok "two checks, one budget: silent-check called 3 times" || bad "two checks, one budget: silent-check called $n times, want 3"
[ "$elapsed" -lt $((2 * TRY_MS + TRY_MS / 2)) ] && ok "two checks, one budget: the hook ends within two tries ($elapsed ms)" \
    || bad "two checks, one budget: $elapsed ms, want less than $((2 * TRY_MS + TRY_MS / 2))"

# A Full project with attribution on: the real bin/silent-check behind a counting wrapper answers 0 at once —
# one call, no retry.
REAL_CHECK="$HARNESS/bin/silent-check"
command -v cygpath >/dev/null 2>&1 && REAL_CHECK="$(cygpath -m "$REAL_CHECK")"
cat >"$T/count-real.cjs" <<EOF
require("node:fs").appendFileSync(process.env.STUB_LOG, "call\n")
require("$REAL_CHECK")
EOF
export STUB_LOG="$T/count-real.log" CLAUDE_SILENT_CHECK_BIN="$T/count-real.cjs"
expect "full, attribution on: a commit with Ticket 05 -> allow through the real check" allow "$FR" 'git commit -m "Fix the button, Ticket 05"'
n="$(calls)"; [ "$n" = 1 ] && ok "full, attribution on: the real check is called once" || bad "full, attribution on: the real check called $n times"
unset STUB_LOG CLAUDE_SILENT_CHECK_BIN

# The default tries, both timing out: the whole hook ends within its own limit in hooks.json, otherwise Claude
# Code would stop the hook and run the command unchecked.
LIMIT_S="$(jq -r '.hooks.PreToolUse[] | .hooks[] | select(.command | test("guard\\.mjs")) | .timeout' "$HOOKS/hooks.json")"
export STUB_LOG="$T/limit.log" STUB_PLAN=sleep CLAUDE_SILENT_CHECK_BIN="$STUB"
t0="$(now_ms)"; got="$(guard "$R" "$CLEAN")"; t1="$(now_ms)"
unset STUB_LOG STUB_PLAN CLAUDE_SILENT_CHECK_BIN
elapsed=$((t1 - t0))
echo "     the hook with two default timeouts took $elapsed ms; its limit in hooks.json is ${LIMIT_S} s"
[[ "$got" == deny*"did not finish"* ]] && ok "default tries, both time out -> deny" || bad "default tries, both time out: ${got:0:300}"
[[ "$LIMIT_S" =~ ^[0-9]+$ ]] && [ "$elapsed" -lt $((LIMIT_S * 1000)) ] && ok "default tries, both time out: the hook ends within its limit" \
    || bad "default tries, both time out: $elapsed ms against a limit of '$LIMIT_S' s"

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
