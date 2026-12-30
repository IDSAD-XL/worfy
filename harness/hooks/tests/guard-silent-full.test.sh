#!/usr/bin/env bash
# Tests of hooks/guard.mjs: in a Full project with attribution on the commands section 3 refuses in a Silent one
# pass, and sections 1 and 2 (destructive git commands, pipes that eat the exit code) work in both. The machine
# is guard-silent-world.sh.
# Run: bash harness/hooks/tests/guard-silent-full.test.sh; exit code 0 means everything passed.
set -u
. "$(cd "$(dirname "$0")" && pwd)/guard-silent-world.sh"

# --- Full project, attribution on: everything passes as before -------------------------------
for c in 'git commit -m "Fix the button, Ticket 05"' 'git switch -c checkout-flow/05' 'gh pr create --title "x" --body "Follows ADR-0042"' \
         $'git commit -m "Fix" -m "Co-Authored-By: Claude Opus <noreply@anthropic.com>"' "$HD" 'git branch checkout-flow'; do
    expect "full: ${c%%$'\n'*} -> allow" allow "$FR" "$c"
done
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

finish
