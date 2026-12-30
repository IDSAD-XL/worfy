#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 3: the repository a command writes into, read as the shell of the command
# reads it, and every spelling of a branch name and of a PR text. The machine is guard-silent-world.sh.
# Run: bash harness/hooks/tests/guard-silent-folder.test.sh; exit code 0 means everything passed.
set -u
. "$(cd "$(dirname "$0")" && pwd)/guard-silent-world.sh"
home_repositories

# --- the repository a command writes into ------------------------------------------------------------
# The folder is read as the shell of the command reads it: `~`, $HOME, $PWD, a variable of the command, pushd and popd.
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

finish
