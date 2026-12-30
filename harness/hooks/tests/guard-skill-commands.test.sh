#!/usr/bin/env bash
# Tests of hooks/guard.mjs on the commands the skills write out: what a skill tells an unattended Session
# (WORFY_UNATTENDED=1) to run is not refused by the guard of the same plugin. The commands are read from the texts, their
# placeholders filled: every bash block and every inline command of a script of the plugin in every file under skills/, so a
# new skill is read without a line here, and a shell block this file does not read (another word after the fence) is named. A wait passes only as a call in the background, and its file has to say so.
# The commit a wave ends with in Silent mode is judged in a Silent project.
# The texts of the end of a wave, of the audit's PR, of the verdicts and of the pass of the gate queue are also checked to
# write out the command this test is about.
# And what must stay refused: a redirection, a file tool or a copy into the run folders and the review marks beside them, and
# the morning merge of the night's PR into the main branch with workflow.ci "pr" (skills/overnight-fix-loop says a person
# merges it).
# Run: bash harness/hooks/tests/guard-skill-commands.test.sh; exit code 0 means everything passed.
# HOME, HARNESS_HOME and the repositories are temporary, land and gh are stand-ins; the guard only decides, no command of the
# texts runs. HOOKS_DIR — a copy of the hooks to test, SKILLS_DIR — a copy of the skills to read.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
SKILLS="${SKILLS_DIR:-$HARNESS/skills}"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
export HOME="$T/home" HARNESS_HOME="$T/home/.claude/worfy-harness" CLAUDE_CONFIG_DIR="$T/home/.claude" WORFY_GUARD_DATA_DIR="$T/data" WORFY_UNATTENDED=1
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN WORFY_GUARD_LOG WORFY_SCHEDULED_RUN XDG_CONFIG_HOME EVAL_HARNESS_HOME
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
R="$T/repo"; W="$R/.claude/worktrees/05"; PAD="$T/scratch"
RUN="$HARNESS_HOME/runs/demo/pay-wave-20261029T080000Z"
mkdir -p "$HOME" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/demo" "$RUN" "$HARNESS_HOME/runs/demo/marks" "$PAD"
git init -q -b main "$R" && printf '.claude/\n' >"$R/.gitignore" && git -C "$R" add -A && git -C "$R" commit -q -m init
git -C "$R" update-ref refs/remotes/origin/main HEAD && git -C "$R" worktree add -q -b pay/05 "$W" main
printf '{"repos":[{"key":"demo","match":"%s","profile":"demo","pm":"npm"}]}\n' "$R" >"$HARNESS_HOME/gate/config.json"
profile() { # <workflow.ci> [<mode>]
    printf '{"schema":2,"name":"demo","mode":"'"${2:-full}"'","attribution":"on","worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"},"workflow":{"merge":"orchestrator","ci":"%s","ci_check":"ci-ok","ci_batch_run":"true"}}\n' \
        "$R/.claude/worktrees" "$1" >"$HARNESS_HOME/projects/demo/profile.json"
}
profile pr
# land says what LAND_LINE says, with the exit code LAND_CODE; gh names main as the base of every PR
printf 'process.stdout.write((process.env.LAND_LINE || "#7 ready") + "\\n"); process.exit(Number(process.env.LAND_CODE || 0))\n' >"$T/land.mjs"
printf 'process.stdout.write("main\\n")\n' >"$T/gh.mjs"
export CLAUDE_LAND_BIN="$T/land.mjs" CLAUDE_GUARD_GH="$T/gh.mjs"

# decide <tool> <command or path> → "allow", or "<deny|ask>: <reason>"; a wait (land --watch) goes in the background, as the texts say
decide() {
    printf '%s' "$2" | node -e '
const text = require("fs").readFileSync(0, "utf8")
const [tool, cwd] = process.argv.slice(1)
process.stdout.write(JSON.stringify({ tool_name: tool, tool_input: tool === "Bash" ? { command: text, ...(/ --watch\b/.test(text) && { run_in_background: true }) } : { file_path: text, content: "x" }, cwd, permission_mode: "bypassPermissions" }))' "$1" "${CWD:-$R}" \
        | node "$GUARD" | node -e 'const out = require("fs").readFileSync(0, "utf8"); if (!out) process.stdout.write("allow"); else { const h = JSON.parse(out).hookSpecificOutput; process.stdout.write(h.permissionDecision + ": " + h.permissionDecisionReason) }'
}
expect() { # <description> <allow|deny> <tool> <command or path>
    local got; got="$(decide "$3" "$4")"
    [ "${got%%:*}" = "$2" ] && ok "$1 -> $2" || bad "$1: want $2, got $got: ${4:0:300}"
}

# commands_of <file> <out folder>: one file per bash block (block-<N>) and per inline command of a script of the plugin
# (inline-<N>), the placeholders filled.
N=7 HEAD_SHA=1111111111111111111111111111111111111111 NEW_SHA=2222222222222222222222222222222222222222
commands_of() {
    mkdir -p "$2"
    node - "$1" "$2" "$(node_path "$HARNESS")" "$R" "$W" "$PAD" "$RUN" "$N" "$HEAD_SHA" "$NEW_SHA" <<'NODE'
const fs = require("fs"), path = require("path")
const [file, out, plugin, repo, tree, pad, run, n, head, moved] = process.argv.slice(2)
const values = {
    "${CLAUDE_PLUGIN_ROOT}": plugin, "<repo>": repo, "<implementer worktree>": tree, "<worktree>": tree, "<audit worktree path>": tree, "<scratchpad>": pad,
    "<run folder>": run, "<state file>…": `${pad}/state.json`, "<epic>": "pay", "<NN>": "05", "<N>": n, "<new head>": moved, "<head>": head, "<branch>": "pay/05",
    "<item>": "1", "<pass|fail>": "pass", "<platform>": "macos", "<copy>": "dev", "<sha|->": "-", "<check exit>": "0", "<comment exit>": "0", "<path>": `${run}/decisions.tsv`,
    "<success|failure>": "success", "<base>": "main", "<tickets>": "05, 06",
}
const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")
const blocks = [...text.matchAll(/^( *)```bash\n([\s\S]*?)^ *```$/gm)].map((m) => m[2].replace(new RegExp(`^${m[1]}`, "gm"), ""))
const inline = [...text.replace(/^ *```[\s\S]*?^ *```$/gm, "").matchAll(/`([^`]*\/bin\/[a-z-]+" [^`]*)`/g)].map((m) => m[1].replace(/\n */g, " "))
const write = (kind) => (command, i) => {
    for (const [k, v] of Object.entries(values)) command = command.split(k).join(v)
    // a placeholder with no value here is a word: left as it is, the shell would read < and > as redirections
    command = command.replace(/<[A-Za-z](?:[^<>\n]*[^<>\s])?>/g, "word")
    fs.writeFileSync(path.join(out, `${kind}-${String(i + 1).padStart(2, "0")}`), command)
}
blocks.forEach(write("block"))
inline.forEach(write("inline"))
NODE
}
# fences <folder>: "<count> <file>" for every text with shell blocks, by the opening fences alone and not by the reading of
# commands_of: any word for a shell, any indentation, in a quote or a list too.
fences() {
    (cd "$1" && grep -rciE --include='*.md' '^[^A-Za-z0-9`~]*(`{3,}|~{3,}) *(bash|sh|shell|zsh|ksh|console|shellsession|shell-session|powershell|pwsh|cmd|bat)([^A-Za-z0-9]|$)' .) | sed -nE 's|^\./(.*):([1-9][0-9]*)$|\2 \1|p' | LC_ALL=C sort
}
# read_blocks <folder of command folders> <list of "folder TAB skill file">: the same lines, by the blocks commands_of wrote
read_blocks() {
    local folder file count
    while IFS=$'\t' read -r folder file; do
        count="$(find "$1/$folder" -name 'block-*' | wc -l | tr -d ' ')"
        [ "$count" = 0 ] || echo "$count $file"
    done <"$2" | LC_ALL=C sort
}
# walk <folder of command folders> <list of "folder TAB skill file"> <cwd>: every command through the guard, 6 at a time; one line
# per command, "ok|FAIL TAB skill file TAB number TAB what". A command refused in the foreground and allowed in the background
# is a wait: right when its file says run_in_background.
walk() {
    node - "$1" "$2" "$3" "$GUARD" "$SKILLS" <<'NODE'
const fs = require("fs"), path = require("path"), { spawn } = require("child_process")
const [root, list, cwd, guard, skills] = process.argv.slice(2)
const decide = (command, background) =>
    new Promise((done) => {
        const child = spawn(process.execPath, [guard], { stdio: ["pipe", "pipe", "pipe"] })
        let out = "", err = ""
        child.stdout.on("data", (d) => (out += d))
        child.stderr.on("data", (d) => (err += d))
        child.on("close", (code) => {
            if (code !== 0) return done(`exit ${code}: ${err}`)
            if (!out) return done("allow")
            const h = JSON.parse(out).hookSpecificOutput
            done(`${h.permissionDecision}: ${h.permissionDecisionReason}`)
        })
        child.stdin.end(JSON.stringify({ tool_name: "Bash", tool_input: { command, ...(background && { run_in_background: true }) }, cwd, permission_mode: "bypassPermissions" }))
    })
const jobs = fs.readFileSync(list, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    const [folder, file] = l.split("\t")
    return fs.readdirSync(path.join(root, folder)).sort().map((n) => ({ file, n, command: fs.readFileSync(path.join(root, folder, n), "utf8") }))
})
const one = async (j) => {
    const front = await decide(j.command, false)
    if (front === "allow") return ["ok", "allow"]
    if ((await decide(j.command, true)) !== "allow") return ["FAIL", `${front} <- ${j.command.slice(0, 300)}`]
    return /run_in_background/.test(fs.readFileSync(path.join(skills, j.file), "utf8")) ? ["ok", "a wait, in the background"] : ["FAIL", "a wait, and the file does not say run_in_background"]
}
const worker = async () => {
    for (let j; (j = jobs.shift()); ) {
        const [verdict, what] = await one(j)
        process.stdout.write([verdict, j.file, j.n, what.replace(/\s+/g, " ")].join("\t") + "\n")
    }
}
Promise.all(Array.from({ length: 6 }, worker))
NODE
}
# has <folder> <text>: some command of the folder has the text, so the text of the skill still writes it out
has() { grep -qF -- "$2" "$1"/* 2>/dev/null && ok "the text writes out: $2" || bad "no command with: $2"; }

# --- every command of every skill -------------------------------------------------------------------------------------
mkdir -p "$T/all"; : >"$T/all.list"; n=0
while IFS= read -r file; do
    n=$((n + 1)); commands_of "$SKILLS/$file" "$T/all/$n"; printf '%s\t%s\n' "$n" "$file" >>"$T/all.list"
done < <(cd "$SKILLS" && grep -rlE --include='*.md' '^ *```bash|/bin/[a-z-]+" ' . | sed 's|^\./||' | sort)
walk "$T/all" "$T/all.list" "$W" | sort >"$T/walked"
while IFS=$'\t' read -r verdict file number what; do
    [ "$verdict" = ok ] && ok "$file, command $number: $what" || bad "$file, command $number: $what"
done <"$T/walked"
commands="$(find "$T/all" -type f | wc -l | tr -d ' ')"
[ "$n" -gt 30 ] && [ "$commands" -gt 100 ] && [ "$(wc -l <"$T/walked" | tr -d ' ')" = "$commands" ] \
    && ok "all $commands commands of $n files were read and judged" || bad "$n files, $commands commands, judged: $(wc -l <"$T/walked")"

blocks="$(fences "$SKILLS")"
[ -n "$blocks" ] && [ "$blocks" = "$(read_blocks "$T/all" "$T/all.list")" ] \
    && ok "every shell block of the skills was read: $(printf '%s\n' "$blocks" | awk '{n += $1} END {print n}')" \
    || bad "shell blocks this test does not read (< in the texts, > read): $(diff <(printf '%s\n' "$blocks") <(read_blocks "$T/all" "$T/all.list"))"
mkdir -p "$T/odd"
printf '%s\n' '```bash' 'true' '```' '```sh' 'true' '```' '> ```bash' '> true' '> ```' '~~~zsh' 'true' '~~~' '```bash title="x"' 'true' '```' '```json' '{}' '```' >"$T/odd/SKILL.md"
commands_of "$T/odd/SKILL.md" "$T/odd-read/1"; printf '1\tSKILL.md\n' >"$T/odd.list"
got="$(fences "$T/odd") / $(read_blocks "$T/odd-read" "$T/odd.list")"
[ "$got" = "5 SKILL.md / 1 SKILL.md" ] && ok "a shell block written another way is seen as not read" || bad "odd blocks: $got"

# --- the end of a wave ------------------------------------------------------------------------------------------------
commands_of "$SKILLS/epic-wave/step-5-report.md" "$T/step5"
has "$T/step5" "bin/wave-brief\" pay --land $PAD/state.json --save \"$RUN\""
has "$T/step5" 'bin/land" --docs-flush'
LOGLINE="\"$(node_path "$HARNESS")/bin/decision-log\" '$RUN/decisions.tsv' 'wave-finished' 'merged 2' '-'; echo \"EXIT=\$?\""
expect "the end marker of the decision log, its path written out" allow Bash "$LOGLINE"

# The run folders stay a protected area: only the scripts write there, no command and no file tool.
expect "a redirection into the run folder" deny Bash "(cd $R && \"$(node_path "$HARNESS")/bin/wave-brief\" pay) >\"$RUN/wave-brief.txt\""
expect "tee into the run folder" deny Bash "\"$(node_path "$HARNESS")/bin/wave-brief\" pay | tee \"$RUN/wave-brief.txt\""
expect "cp into the run folder" deny Bash "cp $PAD/b.txt \"$RUN/wave-brief.txt\""
expect "Write of the saved brief" deny Write "$RUN/wave-brief.txt"
expect "Write of a review mark beside it" deny Write "$HARNESS_HOME/runs/demo/marks/pay-05.json"
expect "a redirection into the review marks" deny Bash "echo '{}' >$HARNESS_HOME/runs/demo/marks/pay-05.json"

# --- the commit in the Workflow folder, in a Silent project ---------------------------------------------------------------
commands_of "$SKILLS/epic-wave/step-4-order-deploy-and-documents.md" "$T/step4"
COMMIT="$(cat "$(grep -lF 'bin/workflow-commit"' "$T/step4"/block-* | head -n 1)" 2>/dev/null)"
[ -n "$COMMIT" ] && ok "the text writes out: workflow-commit" || bad "no block with workflow-commit"
profile pr silent
for name in continuous-audit owner-check; do
    commands_of "$SKILLS/$name/SKILL.md" "$T/silent-$name"
    TEXT="$(cat "$(grep -lF 'bin/workflow-commit"' "$T/silent-$name"/block-* 2>/dev/null | head -n 1)" 2>/dev/null </dev/null)"
    if [ -n "$TEXT" ]; then expect "Silent: the commit of $name" allow Bash "$TEXT"; else bad "$name: no block with workflow-commit"; fi
done
NUMBERS='05, 06' && MESSAGE="pay: wave of tickets $NUMBERS"
expect "Silent: the commit a wave ends with" allow Bash "$COMMIT"
expect "Silent: git commit in a folder the shell finds out, with the message of the wave" deny Bash "W=\$(profile --field _resolved.workflow_folder); git -C \"\$W\" add -A . && git -C \"\$W\" commit -q -m \"$MESSAGE\""
expect "Silent: the same message in the repository" deny Bash "git commit -q -m \"$MESSAGE\""
profile pr

# --- a push before gh pr create ---------------------------------------------------------------------------------------
commands_of "$SKILLS/continuous-audit/SKILL.md" "$T/audit"
has "$T/audit" 'git push -u origin "$A" && gh pr create --fill'
commands_of "$SKILLS/ship-ticket/step-8-pr-and-ci.md" "$T/pr"
has "$T/pr" 'git push -u origin HEAD:pay/05 && gh pr create --fill'

# --- the pass of the gate queue ---------------------------------------------------------------------------------------
commands_of "$SKILLS/gate-queue/SKILL.md" "$T/gq"
has "$T/gq" "bin/land\" --carry-review 7 --from $HEAD_SHA --to $NEW_SHA -C \"$R\""
MERGE="$(cat "$(grep -lF 'gh pr merge 7 --squash' "$T/gq"/* | head -n 1)")"
got="$(LAND_CODE=1 LAND_LINE='#7 waits: review is missing on 22222222' decide Bash "$MERGE")"
[[ "$got" == deny:*"review is missing on 22222222"* ]] && ok "gate-queue: without the carried mark the merge is refused with land's reason" || bad "gate-queue, no mark: $got"

# --- the morning merge of the night's PR ------------------------------------------------------------------------------
NIGHT="$(awk '/^```bash/{b=""; inb=1; next} /^```$/{if(inb && b ~ /gh pr merge <N> --merge/) printf "%s", b; inb=0} inb{b=b $0 ORS}' "$SKILLS/overnight-fix-loop/SKILL.md")"; NIGHT="${NIGHT//<N>/7}"
[ -n "$NIGHT" ] || bad "overnight-fix-loop: no morning merge in the text"
got="$(LAND_CODE=1 LAND_LINE='#7 waits: review is missing on 11111111' decide Bash "$NIGHT")"
[[ "$got" == deny:* ]] && ok "overnight-fix-loop: with workflow.ci pr the guard refuses the morning merge to the Session" || bad "overnight, pr: $got"
profile batch
expect "overnight-fix-loop: with workflow.ci batch the Session's morning merge" allow Bash "$NIGHT"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
