#!/usr/bin/env bash
# Tests of the commands the skills write out, past what the guard says of them (that is
# hooks/tests/guard-skill-commands.test.sh):
#   - every bash block with `gh pr create` pushes the branch first or names a pushed one with --head: without a terminal gh
#     pushes nothing and refuses the PR;
#   - the audit's two blocks run against a bare origin, under bash and zsh: three audits of one day get three names, and the
#     last one ends with its branch on origin and one `gh pr create`;
#   - no command of a skill puts a list of findings or a reason into quotes, where the shell runs what stands in backticks
#     or the guard refuses it; the verdict commands and `ticket block`, run with such a text in their file, write it as it is;
#   - every file of the plugin a skill or an agent names exists in the plugin, and none sends a reader to the old folder of
#     the profile contract;
#   - the night skill says who merges the morning PR for each workflow.ci.
# gh is always the stub: no network, no real gh, no credential.
# Run: bash harness/bin/tests/skill-commands.test.sh; exit code 0 — everything passed.
# SKILLS_DIR — another copy of the skills to check.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
HARNESS="$(cd "$HERE/../.." && pwd)"
SKILLS="${SKILLS_DIR:-$HARNESS/skills}"
T="$(mktemp -d)"; T="$(cd "$T" && pwd -P)"
trap 'rm -rf "$T"' EXIT
. "$HERE/real-home.sh"
. "$HERE/gh-stand-in.sh"
home_before="$(real_home_snapshot "$HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
check() { local name="$1"; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
SHELLS=(bash zsh)
# Git Bash on Windows has no zsh; elsewhere a missing zsh fails the zsh cases
case "$(uname -s)" in MINGW* | MSYS*) command -v zsh >/dev/null 2>&1 || SHELLS=(bash) ;; esac
GHX="$T/ghx"; mkdir -p "$GHX"
printf '#!/usr/bin/env bash\necho "$*" >>"$GH_LOG"\nprev=""\nfor a in "$@"; do [ "$prev" = --body-file ] && cat "$a" >"$GH_LOG.body"; prev=$a; done\nexit 0\n' >"$GHX/gh"; chmod +x "$GHX/gh"
refusing_gh_exe "$GHX/gh"
export PATH="$GHX:$PATH" GH_LOG="$T/gh.log"
gh_guard - "$GHX/gh" "$GHX/gh"

# block <file> <text>: the bash block of the file with the text in it
block() { awk -v m="$2" '/^ *```bash/{inb=1; buf=""; next} /^ *```/{if(inb && index(buf,m)) printf "%s", buf; inb=0; next} inb{buf=buf $0 "\n"}' "$1"; }

# --- gh pr create needs a pushed branch -------------------------------------------------------------------------------
creates="$(find "$SKILLS" -name '*.md' -print0 | xargs -0 perl -0777 -ne '
    s/\r\n/\n/g; (my $name = $ARGV) =~ s{.*/skills/}{};
    while (/^ *```bash\n(.*?)^ *```/gms) { my $b = $1; next unless $b =~ /^(.*?)(gh pr create[^\n]*(?:\\\n[^\n]*)*)/s; my ($before, $call) = ($1, $2);
        print(($before =~ /git (?:-C \S+ )?push / || $call =~ / --head /) ? "ok $name\n" : "BAD $name\n") }' | sort)"
[ "$(grep -c '^ok ' <<<"$creates")" -ge 4 ] && ! grep -q '^BAD' <<<"$creates" \
    && ok "every block with gh pr create pushes first or names --head: $(grep -c '^ok ' <<<"$creates") blocks" || bad "gh pr create with no push before it: $creates"

# --- the audit: three on one day, then its PR -------------------------------------------------------------------------
AUDIT="$SKILLS/continuous-audit/SKILL.md"
B0="$(block "$AUDIT" 'git worktree add "../$A"')"; B4="$(block "$AUDIT" 'gh pr create')"
[ -n "$B0" ] && [ -n "$B4" ] || bad "audit: the blocks of phases 0 and 4 are not in $AUDIT"
mkdir -p "$T/plugin/bin"
printf '#!/usr/bin/env bash\ncase "$*" in *worktree.base) echo origin/main ;; *tickets.root) echo .scratch/ ;; *) exit 4 ;; esac\n' >"$T/plugin/bin/profile"
printf '#!/usr/bin/env bash\ncase "$*" in *--json*) echo "{\\"tickets\\":[]}" ;; *) echo "stage line" ;; esac\n' >"$T/plugin/bin/epic-status"
printf '#!/usr/bin/env bash\n[ "$*" = --main-branch ] && echo main || exit 2\n' >"$T/plugin/bin/land"
chmod +x "$T/plugin/bin/profile" "$T/plugin/bin/epic-status" "$T/plugin/bin/land"
export CLAUDE_PLUGIN_ROOT="$T/plugin"
# the day of the audits does not change while the cases run
mkdir -p "$T/day" && printf '#!/usr/bin/env bash\necho 2026-10-29\n' >"$T/day/date" && chmod +x "$T/day/date"
for sh in "${SHELLS[@]}"; do
    A="$T/audit-$sh"; mkdir -p "$A"
    git init -q --bare -b main "$A/origin.git" && git clone -q "$A/origin.git" "$A/repo" 2>/dev/null
    mkdir -p "$A/repo/.scratch/old" && echo x >"$A/repo/.scratch/old/spec.md" && git -C "$A/repo" add -A && git -C "$A/repo" commit -q -m init && git -C "$A/repo" push -q origin main 2>/dev/null
    day=audit-2026-10-29
    for want in "$day" "$day-2" "$day-3"; do
        got="$(cd "$A/repo" && PATH="$T/day:$PATH" "$sh" -c "$B0"$'\necho "at $(basename "$PWD") on $(git branch --show-current)"' 2>&1 | tail -n 1)"
        [ "$got" = "at $want on $want" ] && ok "$sh: audit, phase 0: $want has a branch and a worktree of its own" || bad "$sh: audit, phase 0: want $want, got [$got]"
    done
    # a name another machine's audit took on origin, seen after the fetch, is taken too
    git -C "$A/origin.git" update-ref "refs/heads/$day-4" main
    got="$(cd "$A/repo" && PATH="$T/day:$PATH" "$sh" -c "$B0"$'\necho "at $(basename "$PWD") on $(git branch --show-current)"' 2>&1 | tail -n 1)"
    [ "$got" = "at $day-5 on $day-5" ] && ok "$sh: audit, phase 0: a branch of that name on origin is passed over" || bad "$sh: audit, phase 0, a name on origin: [$got]"
    W="$A/$day-3"; mkdir -p "$W/.scratch/$day-3" && echo '# spec' >"$W/.scratch/$day-3/spec.md"
    : >"$GH_LOG"; b="${B4//<audit worktree path>/$W}"
    got="$("$sh" -c "$b" 2>&1 | tail -n 1)"
    [ "$got" = "EXIT=0" ] && [ "$(cat "$GH_LOG")" = "pr create --fill --base main" ] && [ "$(git -C "$A/origin.git" rev-parse "$day-3")" = "$(git -C "$W" rev-parse HEAD)" ] \
        && [ "$(git -C "$W" rev-parse --abbrev-ref '@{upstream}')" = "origin/$day-3" ] \
        && ok "$sh: audit, phase 4: the branch is on origin with its commit, then one gh pr create" || bad "$sh: audit, phase 4: [$got] gh [$(cat "$GH_LOG")] origin $(git -C "$A/origin.git" branch --list | tr '\n' ' ')"
    # origin refuses the push: no PR of a branch that is not there
    git -C "$W" commit -q --allow-empty -m more && mkdir -p "$W/.scratch/$day-3" && echo more >>"$W/.scratch/$day-3/spec.md" && git -C "$W" remote set-url origin "$A/nowhere.git"
    : >"$GH_LOG"; got="$("$sh" -c "$b" 2>/dev/null | tail -n 1)"
    [ "$got" != "EXIT=0" ] && [[ "$got" == EXIT=* ]] && [ ! -s "$GH_LOG" ] && ok "$sh: audit, phase 4: a refused push -> no gh pr create, the exit code says so" || bad "$sh: audit, phase 4, push refused: [$got] gh [$(cat "$GH_LOG")]"
done

# --- findings never stand in quotes -----------------------------------------------------------------------------------
quoted="$(grep -rnE --include='*.md' -- '(--body|-m|--option|--question|block <epic> <NN>) ["'"'"'][^"'"'"']*<(list|Act on|the findings|the gate.s findings|reason[^>]*|findings[^>]*)>' "$SKILLS" "$HARNESS/agents" | sed "s|$SKILLS/||")"
[ -z "$quoted" ] && ok "no command of a skill or an agent has findings or a reason in quotes" || bad "findings in quotes: $quoted"
# The verdict commands with a finding that quotes a command: the text arrives as it is and the command does not run.
GATE="$SKILLS/epic-wave/step-3-verification-gate.md" MAX="$SKILLS/max-review/SKILL.md"
PAD="$T/pad"; mkdir -p "$PAD"; git init -q -b main "$T/wt" && git -C "$T/wt" commit -q --allow-empty -m init
FINDING="REJECTED: a.ts:3 — \`touch $T/ran\` and \$(touch $T/ran) stay in the text"
fill() { local b="${1//<scratchpad>/$PAD}"; b="${b//<epic>/pay}"; b="${b//<implementer worktree>/$T/wt}"; b="${b//<worktree>/$T/wt}"; b="${b//<base>/main}"; b="${b//<NN>/7}"; printf '%s' "${b//<N>/7}"; }
CV="$(block "$GATE" 'gh pr comment <N>')" CG="$(block "$GATE" 'commit --allow-empty')" CM="$(block "$MAX" 'gh pr comment <N>')"
for sh in "${SHELLS[@]}"; do
    rm -f "$T/ran" "$GH_LOG.body"
    printf '%s\n' "$FINDING" >"$PAD/gate-7.md"
    "$sh" -c "$(fill "$CV")" >/dev/null 2>&1
    [ "$(cat "$GH_LOG.body" 2>&1)" = "$FINDING" ] && [ ! -e "$T/ran" ] && ok "$sh: the gate's verdict as a PR comment: the text as it is, nothing in it ran" || bad "$sh: verdict comment: [$(cat "$GH_LOG.body" 2>&1)] ran: $(ls "$T/ran" 2>&1)"
    printf 'gate: %s\n' "$FINDING" >"$PAD/gate-7.md"
    "$sh" -c "$(fill "$CG")" >/dev/null 2>&1
    [ "$(git -C "$T/wt" log -1 --format=%s)" = "gate: $FINDING" ] && [ ! -e "$T/ran" ] && ok "$sh: the gate's verdict as an empty commit: the same" || bad "$sh: verdict commit: [$(git -C "$T/wt" log -1 --format=%s)]"
    printf 'MAX-REVIEW: %s\n' "$FINDING" >"$PAD/max-review-7.md"; rm -f "$GH_LOG.body"
    "$sh" -c "$(fill "$CM")" >/dev/null 2>&1
    [ "$(cat "$GH_LOG.body" 2>&1)" = "MAX-REVIEW: $FINDING" ] && [ "$(git -C "$T/wt" log -1 --format=%s)" = "MAX-REVIEW: $FINDING" ] && [ ! -e "$T/ran" ] \
        && ok "$sh: the max-review verdict, comment and commit: the same" || bad "$sh: max-review verdict: [$(cat "$GH_LOG.body" 2>&1)] [$(git -C "$T/wt" log -1 --format=%s)]"
done
# ticket block with its texts from files, by the plugin's own bin/ticket on a claimed ticket of a repository of the test: two
# findings in one line are taken as they are; a list of two lines is refused with exit 2 and the ticket stays claimed, so
# each text says one line and shows the exit code.
TK="$T/tk"; TF="$TK/.scratch/pay/issues/7-cart.md"
mkdir -p "$TK/.scratch/pay/issues" "$T/home" "$T/hh" "$T/profiles/t" && git init -q -b main "$TK"
printf '{"repos":[{"key":"t","match":"%s","profile":"t","pm":"npm"}]}\n' "$(node_path "$TK")" >"$T/config.json"
printf '{"schema":1,"name":"t","workflow":{"finish":"pr-green-ci"}}\n' >"$T/profiles/t/profile.json"; : >"$T/profiles/t/rules.md"
# blocked <shell> <command>: the ticket claimed again, then the command in the ticket's repository
blocked() {
    printf '# 7 — cart\n\nType: task\nStatus: claimed 2026-10-29T09:00Z\nBlocked by: —\n' >"$TF"; rm -f "$T/ran"
    (cd "$TK" && env -u CLAUDE_PROFILE_BIN -u CLAUDE_TICKET_BIN -u EVAL_HARNESS_HOME HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_GATE_CONFIG="$T/config.json" CLAUDE_PROFILES_DIR="$T/profiles" \
        CLAUDE_PLUGIN_ROOT="$(node_path "$HARNESS")" "$1" -c "$(fill "$2")") >"$T/ticket.out" 2>&1
}
STEP2="$SKILLS/epic-wave/step-2-dispatch.md" STEP4="$SKILLS/epic-wave/step-4-order-deploy-and-documents.md"
BS="$(block "$STEP4" '/bin/ticket" block' | sed -n '/ block <epic>/,$p')" BX="$(block "$MAX" '/bin/ticket" block')"
# the inline command of section 2: its start with the question, or with the action
span() { grep -oE -- "\`$1[^\`]*\`" "$STEP2" | head -n 1 | tr -d '\`'; }
B2="$(span '"[^`]*/bin/ticket" block')"; TAIL='; echo "EXIT=$?"'
BQ="$B2 $(span '--question')$TAIL" BA="$B2 $(span '--action')$TAIL"
[ -n "$B2" ] && grep -qF -- "with \`$TAIL\` last" "$STEP2" && ok "epic-wave, section 2: the block command with its exit code is in the text" || bad "epic-wave, section 2: no block command: [$B2]"
TWO="$FINDING; b.ts:9 — the second finding"
# line <text>: the ticket file has the line
line() { grep -qxF -- "$1" "$TF"; }
for sh in "${SHELLS[@]}"; do
    printf '%s\n' "$TWO" >"$PAD/block-7-reason.txt"; printf 'Rework: %s\n' "$TWO" >"$PAD/block-7-rework.txt"; printf '%s\n' "$TWO" >"$PAD/act-on-7.txt"
    printf 'Which `store` keeps it?\n' >"$PAD/block-7-question.txt"; printf 'Postgres (recommended)\n' >"$PAD/block-7-option-1.txt"; printf 'SQLite, `touch %s`\n' "$T/ran" >"$PAD/block-7-option-2.txt"
    printf 'Close `#12` on GitHub\n' >"$PAD/block-7-action.txt"
    blocked "$sh" "$BS"
    [ "$(tail -n 1 "$T/ticket.out")" = EXIT=0 ] && grep -q '^Status: blocked' "$TF" && line "Blocked reason: $TWO" && line "Question: Rework or merge PR #7 as is?" && line "- Rework: $TWO" && line "- Merge as is" && [ ! -e "$T/ran" ] \
        && ok "$sh: epic-wave, section 4: two findings in one line block the ticket with its question" || bad "$sh: epic-wave, section 4: $(cat "$T/ticket.out" "$TF")"
    blocked "$sh" "$BX"
    [ "$(tail -n 1 "$T/ticket.out")" = EXIT=0 ] && line "Blocked reason: max-review REJECTED, PR #7: $TWO" && line "- Rework: $TWO" && [ ! -e "$T/ran" ] \
        && ok "$sh: max-review: the same" || bad "$sh: max-review: $(cat "$T/ticket.out" "$TF")"
    blocked "$sh" "$BQ"
    [ "$(tail -n 1 "$T/ticket.out")" = EXIT=0 ] && line "Blocked reason: $TWO" && line 'Question: Which `store` keeps it?' && line '- Postgres (recommended)' && line "- SQLite, \`touch $T/ran\`" && [ ! -e "$T/ran" ] \
        && ok "$sh: epic-wave, section 2: a question to the owner with its options" || bad "$sh: epic-wave, section 2, question: $(cat "$T/ticket.out" "$TF")"
    blocked "$sh" "$BA"
    [ "$(tail -n 1 "$T/ticket.out")" = EXIT=0 ] && line 'Action: Close `#12` on GitHub' && ok "$sh: epic-wave, section 2: an action of the owner" || bad "$sh: epic-wave, section 2, action: $(cat "$T/ticket.out" "$TF")"
    printf -- '- %s\n- b.ts:9\n' "$FINDING" >"$PAD/act-on-7.txt"; printf 'Rework:\n- %s\n- b.ts:9\n' "$FINDING" >"$PAD/block-7-rework.txt"
    for b in "$BS" "$BX"; do
        blocked "$sh" "$b"
        [ "$(tail -n 1 "$T/ticket.out")" = EXIT=2 ] && grep -q '^Status: claimed' "$TF" && ok "$sh: a list of two lines -> EXIT=2, the ticket is still claimed" || bad "$sh: a list: $(cat "$T/ticket.out" "$TF")"
    done
done
for f in "$STEP4" "$MAX"; do
    check "${f#"$SKILLS/"}: one line, findings joined by ; and what a refusal means" bash -c 't="$(tr -s "\n " " " <"$1")"; [[ "$t" == *"one line"*"findings joined by \`; \`"*"never a list"*"Any other code than \`EXIT=0\` — refused and nothing written"* ]]' _ "$f"
done

# --- the files the texts name are in the plugin -----------------------------------------------------------------------
missing="" named=0
while IFS= read -r p; do
    named=$((named + 1)); [ -e "$HARNESS/$p" ] || missing="$missing $p"
done < <(grep -rhoE --include='*.md' '\$\{CLAUDE_PLUGIN_ROOT\}/[A-Za-z0-9_./-]+' "$SKILLS" "$HARNESS/agents" | sed 's/^\${CLAUDE_PLUGIN_ROOT}\///; s/[./]*$//' | grep . | sort -u)
[ "$named" -gt 40 ] && [ -z "$missing" ] && ok "each of the $named plugin files the skills and the agents name exists" || bad "named, not in the plugin ($named read):$missing"
old="$(grep -rn --include='*.md' '\.claude/profiles/README' "$SKILLS" "$HARNESS/agents" | sed "s|$SKILLS/||")"
[ -z "$old" ] && ok "no skill sends to a profile contract outside the plugin" || bad "the old path of the profile contract: $old"
for s in continuous-audit overnight-fix-loop tickets-to-tasks; do
    check "$s names the contract of the plugin" grep -qF '${CLAUDE_PLUGIN_ROOT}/profiles/README.md' "$SKILLS/$s/SKILL.md"
done
check "continuous-audit: a project with no profile goes to connect-project" grep -qF 'skill `/worfy:connect-project`' "$AUDIT"

# --- who merges the night's PR ----------------------------------------------------------------------------------------
S3="$(awk '/^## 3\. Morning report/{s=1; next} s && /^## /{exit} s' "$SKILLS/overnight-fix-loop/SKILL.md" | tr -s '\n ' ' ')"
for p in '- `pr` — **the human merges the PR on GitHub**' 'No agent merges it: the guard hook' 'Do not run the command' '- `batch` — the session merges after the human'"'"'s "yes"' 'must print `MERGED` first'; do
    [[ "$S3" == *"$p"* ]] && ok "overnight-fix-loop, section 3: $p" || bad "overnight-fix-loop, section 3 lacks: $p"
done

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || bad "the real home changed"
echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
