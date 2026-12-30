#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 3: a text file the same command writes, the blocks of the skills that send
# one, and the patterns of a case. The machine is guard-silent-world.sh.
# Run: bash harness/hooks/tests/guard-silent-file.test.sh; exit code 0 means everything passed.
set -u
. "$(cd "$(dirname "$0")" && pwd)/guard-silent-world.sh"
home_repositories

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

finish
