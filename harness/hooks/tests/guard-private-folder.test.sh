#!/usr/bin/env bash
# Tests of hooks/guard.mjs on the skill human-review-setup: every command its texts write out passes
# in a Session with no person at it (WORFY_UNATTENDED=1), though the private folder it fills lies in the Harness home, a
# protected area: `review-history put` and `install` are the only writes. A write there by a file tool, a redirection or
# cp is still refused, and the removal of the folder ("Refuse" of step 7) still a question to the person.
# The commands are read from the texts (harness/skills/human-review-setup/*.md): the ```bash blocks and the inline
# commands of a script of the plugin, their placeholders filled.
# Run: bash harness/hooks/tests/guard-private-folder.test.sh; exit code 0 means everything passed.
# HOME, HARNESS_HOME and the repository are temporary; the guard only decides, no command of the texts runs.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
GUARD="${HOOKS_DIR:-$HARNESS/hooks}/guard.mjs"
SKILL="$HARNESS/skills/human-review-setup"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/home/.claude" WORFY_GUARD_DATA_DIR="$T/data" WORFY_UNATTENDED=1
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN WORFY_GUARD_LOG XDG_CONFIG_HOME EVAL_HARNESS_HOME
PF="$T/hh/projects/demo/state/human-review"
R="$T/repo"
mkdir -p "$HOME/.claude" "$PF/raw" "$R"

# decide <tool> <command or path> → allow, deny or ask
decide() {
    printf '%s' "$2" | node -e '
const text = require("fs").readFileSync(0, "utf8")
const [tool, cwd] = process.argv.slice(1)
process.stdout.write(JSON.stringify({ tool_name: tool, tool_input: tool === "Bash" ? { command: text } : { file_path: text, content: "x" }, cwd, permission_mode: "bypassPermissions" }))' "$1" "$R" \
        | node "$GUARD" | node -e 'const out = require("fs").readFileSync(0, "utf8"); process.stdout.write(out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "allow")'
}
expect() { # <description> <allow|deny|ask> <tool> <command or path>
    got="$(decide "$3" "$4")"
    [ "$got" = "$2" ] && ok "$1" || bad "$1: want $2, got $got: ${4:0:200}"
}

# --- the commands of the texts --------------------------------------------------------------------------------------
# One file per command in $T/commands/, its name the text it comes from.
mkdir "$T/commands"
node - "$SKILL" "$T/commands" "$(node_path "$HARNESS")" "$PF" "$R" <<'NODE'
const fs = require("fs"), path = require("path")
const [skill, out, plugin, folder, repo] = process.argv.slice(2)
const values = { "<private folder>": folder, "<_resolved.dir>/state/human-review": folder, "<plugin>": plugin, "${CLAUDE_PLUGIN_ROOT}": plugin, "<project root>": repo, "<name>": "raw/batches.json", "<batch>": "src-1", "<file>": path.dirname(out) + "/scratch/src-1.jsonl", "<PR>": "web-412", "<date>": "2026-06-01", "<YYYY-MM-DD>": "2026-06-01" }
for (const file of ["SKILL.md", "analyse.md", "write.md", "check.md", "refresh.md"]) {
    const text = fs.readFileSync(path.join(skill, file), "utf8").replace(/\r\n/g, "\n")
    const blocks = [...text.matchAll(/^( *)```bash\n([\s\S]*?)^ *```$/gm)].map((m) => m[2].replace(new RegExp(`^${m[1]}`, "gm"), ""))
    const inline = [...text.replace(/^ *```[\s\S]*?^ *```$/gm, "").matchAll(/`([^`]*\/bin\/[a-z-]+" [^`]*)`/g)].map((m) => m[1].replace(/\n */g, " "))
    ;[...blocks, ...inline].forEach((command, i) => {
        for (const [k, v] of Object.entries(values)) command = command.split(k).join(v)
        fs.writeFileSync(path.join(out, `${file}-${String(i + 1).padStart(2, "0")}`), command)
    })
}
NODE
puts=0
for c in "$T/commands"/*; do
    command="$(cat "$c")"
    case "$command" in *'review-history" put '* | *'review-history" install'* | *'review-history" -C '*) puts=$((puts + 1)) ;; esac
    expect "no person at the Session: $(basename "$c") passes ($(printf '%s' "$command" | head -1 | sed "s|$(node_path "$HARNESS")/||g; s|$PF|<private folder>|g" | cut -c1-90))" allow Bash "$command"
done
[ "$puts" -ge 10 ] && ok "the texts write out $puts commands of put and install" || bad "only $puts commands of put and install found in the texts"

RH="$(node_path "$HARNESS/bin/review-history")"
expect "named through a variable, two commands in one call -> allow" allow Bash "H=\"$RH\"; \"\$H\" stats | \"\$H\" put raw/stats.json; \"\$H\" put research.md <<'X'
see > $PF/research.md
X"
E2="$(WORFY_UNATTENDED=0 decide Bash "\"$RH\" put research.md --from \"$PF/raw/refresh/research.md\"")"
[ "$E2" = allow ] && ok "a person at the Session is not asked about put" || bad "a manual Session: put got $E2"

# --- the folder stays protected ------------------------------------------------------------------------------------
expect "Write into the private folder -> deny" deny Write "$PF/research.md"
expect "a redirection into it -> deny" deny Bash "echo x > \"$PF/raw/stats.json\""
expect "cp into it -> deny" deny Bash "cp a.md \"$PF/research.md\""
RM="$(grep -o 'rm -rf "<_resolved.dir>/state/human-review"' "$SKILL/SKILL.md" | sed "s|<_resolved.dir>/state/human-review|$PF|")"
[ -n "$RM" ] && expect "the removal of step 7 with no person -> deny" deny Bash "$RM" || bad "no removal in step 7 of SKILL.md"
got="$(WORFY_UNATTENDED=0 decide Bash "$RM")"
[ "$got" = ask ] && ok "the removal of step 7 with a person at the Session -> ask" || bad "the removal in a manual Session: want ask, got $got"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
