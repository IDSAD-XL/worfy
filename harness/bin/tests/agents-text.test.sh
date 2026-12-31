#!/usr/bin/env bash
# Text of the Harness agents (harness/agents/{implementer,reviewer,scout}.md) after the move to the
# plugin: English text, paths through ${CLAUDE_PLUGIN_ROOT}, the worfy:
# prefix for skills and agents, EXIT=$? instead of the old Russian exit-code line, an unchanged
# JSON report of the implementer, the English brief labels shared with skill epic-wave, the code map
# the scout reads first (bin/code-map), and
# Cyrillic only in the strings other programs and files still expect.
# Run: bash harness/bin/tests/agents-text.test.sh; exit code 0 means every check passed.
# AGENTS_DIR checks another copy of the agents.
set -u
AGENTS="${AGENTS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/agents}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
has() { grep -qF -- "$2" "$AGENTS/$1.md"; } # $1 = agent, $2 = literal text
# strip FILE STRING...: print FILE without every literal STRING. Perl, not ${t//"$s"/}: bash 3.2
# (macOS) mangles a quoted ~ in that pattern.
strip() {
    local f="$1"; shift
    STRIP="$(printf '%s\n' "$@")" perl -CSD -0777 -pe \
        'BEGIN { @s = grep { length } split /\n/, $ENV{STRIP}; utf8::decode($_) for @s } for my $s (@s) { s/\Q$s\E//g }' "$f"
}

ALL="implementer reviewer scout"
for a in $ALL; do
    [ -f "$AGENTS/$a.md" ] || { bad "$a.md not found in $AGENTS"; echo "passed $pass, failed $fail"; exit 1; }
done
# The agents as they read in full: each definition with the files of skill ship-ticket it names on a
# `Read` line put in place (skill-text.sh). A part moved out of a definition to keep its starting
# context small (bin/start-context) is checked where the definition puts it. ROOT is the Harness
# around the definitions, for the other files this test reads.
ROOT="$AGENTS/.."
. "$(dirname "$0")/skill-text.sh"
mkdir -p "$T/agents"
for a in $ALL; do
    skill_text "$AGENTS/$a.md" "$T/agents/$a.md" || { bad "$a.md: cannot put its step files in place"; echo "passed $pass, failed $fail"; exit 1; }
done
AGENTS="$T/agents"
# The rework round opens on every rework brief, not only after a REJECTED: epic-wave sends the same brief
# (`Rework:`, `Findings:`) after a red check and for a small ticket handed over.
REWORK_PTR="$(grep -F 'skills/ship-ticket/implementer-rework-round.md` when' "$ROOT/agents/implementer.md")"
[[ "$REWORK_PTR" == *'`Rework:`'* && "$REWORK_PTR" == *'`Findings:`'* ]] \
    && ok "implementer: the rework round opens on a brief with Rework: or Findings:" \
    || bad "implementer: the rework-round pointer does not name Rework: and Findings: [$REWORK_PTR]"

# The one sentence that may name ~/.claude/bin: Profile values of schema 1 that start with it.
BIN_RULE='`~/.claude/bin/` (schema 1)'
# --- 1. ~/.claude only as transcripts, the brief label and the schema-1 rule ------------------
for a in $ALL; do
    left="$(strip "$AGENTS/$a.md" '~/.claude/projects' 'Write to ~/.claude' "$BIN_RULE" | grep -nE '~/\.claude|\$HOME/\.claude|\$\{HOME\}/\.claude')"
    [ -z "$left" ] && ok "$a: ~/.claude only as ~/.claude/projects, 'Write to ~/.claude' and the schema-1 rule" \
        || bad "$a: other ~/.claude paths: $left"
done

# --- 2. Profile and Gate through ${CLAUDE_PLUGIN_ROOT} ----------------------------------------
for a in $ALL; do
    has "$a" '`${CLAUDE_PLUGIN_ROOT}/bin/profile -C <' && has "$a" '`${CLAUDE_PLUGIN_ROOT}/bin/profile` in the current directory' \
        && ok "$a: first action runs \${CLAUDE_PLUGIN_ROOT}/bin/profile" || bad "$a: no \${CLAUDE_PLUGIN_ROOT}/bin/profile call"
    sed -n '/^---$/,/^---$/p' "$AGENTS/$a.md" | grep '^description:' | grep -qF '${CLAUDE_PLUGIN_ROOT}/bin/profile' \
        && ok "$a: description names \${CLAUDE_PLUGIN_ROOT}/bin/profile" || bad "$a: description does not name \${CLAUDE_PLUGIN_ROOT}/bin/profile"
done
has implementer 'node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"' \
    && ok "implementer: gate through \${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" || bad "implementer: no \${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs fast call"
# A brief with "Temporary HOME: yes": the checks and the gate run with HOME in a temporary folder,
# by one recipe. The reference text is the recipe of skills/epic-wave/SKILL.md, section 2:
# epic-wave-ship-ticket.test.sh pins it word for word and runs it. Both agents carry the same lines,
# the exit-3 rule and the rule about the gate's writes into the real Harness home.
EW_REF="${EPIC_WAVE_SKILL_FILE:-$ROOT/skills/epic-wave/SKILL.md}"
# The skill as an agent reads it in full: SKILL.md with its step files in place (skill-text.sh). Every check of
# epic-wave below reads this text.
mkdir -p "$T/epic-wave"
skill_text "$EW_REF" "$T/epic-wave/SKILL.md" || bad "cannot assemble $EW_REF"
EW_REF="$T/epic-wave/SKILL.md"
# recipe_of FILE: the recipe's lines, unindented, from the line that reads the Harness home to bin/verify, the answer of the gate.
recipe_of() {
    awk '{ l = $0; sub(/\r$/, "", l); sub(/^ +/, "", l) } l ~ /^H="\$\(node / { p = 1 } p && l ~ /^```/ { exit } p { print l }' "$1"
}
flat_has() { tr '\r\n' '  ' <"$1" | tr -s ' ' | grep -qF -- "$2"; } # $1 = file, $2 = literal text, line breaks as spaces
RECIPE="$(recipe_of "$EW_REF" 2>/dev/null)"
[ -n "$RECIPE" ] && ok "the reference recipe is in $EW_REF" || bad "no temporary HOME recipe in $EW_REF"
[[ "$RECIPE" == *'/hooks/gate.mjs" fast </dev/null ); echo "EXIT=$?"'*'HARNESS_HOME="$H"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree> ); echo "EXIT=$?"'* ]] \
    && ok "the temporary HOME recipe asks bin/verify after the gate, with the same Harness home" || bad "the temporary HOME recipe names no bin/verify after the gate: [$RECIPE]"
EXIT3_RULE='An exit 3 of the gate under a temporary HOME without `HARNESS_HOME` is an error of the run'"'"'s environment, not of the code: run the gate again by the recipe, and do not take that exit 3 for the gate'"'"'s verdict.'
WRITE_HH='With `HARNESS_HOME` on the real Harness home the gate writes its verdict, markers and cache there (`<HARNESS_HOME>/gate/state`), as it does without a temporary HOME. That write is allowed whatever the brief'"'"'s line "Write to ~/.claude" says: it is the Harness home, not the transcripts in `~/.claude/projects`.'
for a in implementer reviewer; do
    has "$a" 'With `Temporary HOME: yes` in the brief' && ok "$a: names the brief line 'Temporary HOME: yes'" \
        || bad "$a: no brief line 'Temporary HOME: yes'"
    [ -n "$RECIPE" ] && [ "$(recipe_of "$AGENTS/$a.md")" = "$RECIPE" ] && ok "$a: the temporary HOME recipe of skill epic-wave, word for word" \
        || bad "$a: the temporary HOME recipe is missing or differs from skill epic-wave's"
    flat_has "$AGENTS/$a.md" "$EXIT3_RULE" && ok "$a: the whole exit-3 rule under a temporary HOME" \
        || bad "$a: no rule '$EXIT3_RULE'"
    flat_has "$AGENTS/$a.md" "$WRITE_HH" && ok "$a: the gate's writes into the real Harness home are allowed" \
        || bad "$a: no rule '$WRITE_HH'"
done
VR="${RECIPE//<commands.verify>/true}"; bash -n <<<"${VR//<your tree>/.}" && ok "the temporary HOME recipe parses under bash" \
    || bad "the temporary HOME recipe does not parse under bash"
for a in implementer reviewer; do
    grep -F -- "$BIN_RULE" "$AGENTS/$a.md" | grep -qF '`${CLAUDE_PLUGIN_ROOT}/bin/`' \
        && ok "$a: rule for Profile values starting with ~/.claude/bin/" || bad "$a: no rule for Profile values starting with ~/.claude/bin/"
done

# --- 3. name:, description, the worfy: prefix -------------------------------------------------
for a in $ALL; do
    fm="$(sed -n '1,/^---$/{1d;/^---$/d;p;}' "$AGENTS/$a.md")"
    [ "$(printf '%s\n' "$fm" | sed -n 's/^name: //p')" = "$a" ] && ok "$a: name: is $a" || bad "$a: name: is not $a"
    d="$(printf '%s\n' "$fm" | sed -n 's/^description: //p')"
    if [ -z "$d" ]; then bad "$a: no description"
    elif printf '%s\n' "$d" | perl -CSD -ne 'exit 1 if /\p{Cyrillic}/'; then ok "$a: description has no Cyrillic"
    else bad "$a: description has Cyrillic"; fi
    left="$(grep -n '/ship-ticket\|/epic-wave' "$AGENTS/$a.md")"
    [ -z "$left" ] && ok "$a: no skill call without worfy:" || bad "$a: skill call without worfy:: $left"
done
has implementer '`/worfy:ship-ticket`, step 8' && ok "implementer: names step 8 of /worfy:ship-ticket (its CI wait is not the implementer's)" \
    || bad "implementer: no /worfy:ship-ticket step 8"
grep -F 'workflow.ticket_skill' "$AGENTS/implementer.md" | grep -F '`ship-ticket`' | grep -qF '`/worfy:ship-ticket`' \
    && ok "implementer: bare ship-ticket in workflow.ticket_skill means /worfy:ship-ticket" \
    || bad "implementer: no rule for a bare ship-ticket in workflow.ticket_skill"
has implementer '`worfy:reviewer`' && ok "implementer: names the reviewer agent as worfy:reviewer" || bad "implementer: no worfy:reviewer"
has reviewer '`worfy:implementer`' && ok "reviewer: names the implementer agent as worfy:implementer" || bad "reviewer: no worfy:implementer"

# --- 3a. prompt cache lifetime: 1 hour only for the implementer -------------------------------
# A subagent gets the 5-minute prompt cache unless its frontmatter asks for more. The implementer
# waits on its checks for 5-60 min at a median of one pause per agent, measured from the
# transcripts by the cost report with its idle option: the 1-hour cache (write 2x the input
# price instead of 1.25x) costs less than rewriting the whole context after each such pause. The
# reviewer and the scout have no such pause at the median and stay on 5 minutes. Claude Code reads
# the key only inside the map `experimental`, so a top-level cacheTtl is a mistake too.
for a in implementer:1h reviewer: scout:; do
    IFS=: read -r who ttl <<<"$a"
    fm="$(sed -n '1,/^---$/{1d;/^---$/d;p;}' "$AGENTS/$who.md")"
    got="$(printf '%s\n' "$fm" | awk '/^experimental:[[:space:]]*$/ { s = 1; next }
        s && /^[[:space:]]+cacheTtl:/ { sub(/^[[:space:]]+cacheTtl:[[:space:]]*/, ""); print; exit }
        s && /^[^[:space:]]/ { exit }')"
    top="$(printf '%s\n' "$fm" | grep -c '^cacheTtl:')"
    if [ "$got" = "$ttl" ] && [ "$top" = 0 ]; then ok "$who: experimental.cacheTtl is '${ttl:-absent}'"
    else bad "$who: experimental.cacheTtl is '${got:-absent}' (top-level cacheTtl lines: $top), expected '${ttl:-absent}'"; fi
done

# --- 4. EXIT=$? instead of the old exit-code line ---------------------------------------------
for a in $ALL; do
    left="$(grep -n 'КОД=' "$AGENTS/$a.md")"
    [ -z "$left" ] && ok "$a: no old exit-code line" || bad "$a: old exit-code line left: $left"
done
[ "$(grep -oF 'echo "EXIT=$?"' "$AGENTS/implementer.md" | wc -l)" -ge 2 ] \
    && ok "implementer: verify and gate print EXIT=\$?" || bad "implementer: fewer than two echo \"EXIT=\$?\""
has reviewer '<commands.verify>; echo "EXIT=$?"' && ok "reviewer: verify prints EXIT=\$?" || bad "reviewer: no <commands.verify>; echo \"EXIT=\$?\""

# --- 5. JSON report of the implementer and its steps 1-6 --------------------------------------
awk '/^## Report/{r=1} r && /^```json$/{j=1; next} j && /^```$/{exit} j' "$AGENTS/implementer.md" >"$T/report.json"
want='["branch","claims","commands","files_changed","not_verified","out_of_scope","pr","removed","self_check","sign_in_needed","ticket","worktree"]'
got="$(jq -c 'keys' "$T/report.json" 2>&1)"
[ "$got" = "$want" ] && ok "implementer: JSON report example parses with jq and has the twelve keys" \
    || bad "implementer: JSON report example: got [$got] want [$want]"
got="$(jq -c '[(.commands[0] | keys), (.claims[0] | keys)]' "$T/report.json" 2>&1)"
# claims[].item: the number of the "done" section item the claim proves (its Evidence line).
[ "$got" = '[["cmd","exit_code"],["evidence","item","text"]]' ] && ok "implementer: commands[] and claims[] keep their keys, claims[] with item" \
    || bad "implementer: commands[]/claims[] keys: [$got]"
# Browser checks: the field sign_in_needed holds entries in exactly two forms, the ones the
# worfy-browser server and its instructions name (worfy checks its side in its own tests); the wave
# report copies them as "<NN>: <entry>"; the brief's line "Browser roles" comes from the ticket's
# Roles: field.
NEEDED='sign-in needed as <role>'
EXPIRED='sign-in expired in Browser profile <name>'
got="$(jq -c '.sign_in_needed' "$T/report.json" 2>&1)"
[ "$got" = "[\"$NEEDED\",\"$EXPIRED\"]" ] && ok "implementer: sign_in_needed shows its two forms" \
    || bad "implementer: sign_in_needed example: [$got]"
for f in "$NEEDED" "$EXPIRED" 'Sign-in expired in Browser profile "<name>"' '`Browser roles`' 'never sign in yourself'; do
    flat_has "$AGENTS/implementer.md" "$f" && ok "implementer: Browser checks name '$f'" || bad "implementer: Browser checks lack '$f'"
done
# One layer per behaviour: a second layer of tests only with a reason in the PR.
ONE_LAYER='A behaviour is tested in one layer (unit, contract or e2e); a second layer needs a reason in the PR description.'
flat_has "$AGENTS/implementer.md" "$ONE_LAYER" && ok "implementer: the one-layer rule of tests" || bad "implementer: no one-layer rule: $ONE_LAYER"
for f in "\`<NN>: $NEEDED\`" "\`<NN>: $EXPIRED\`" 'Browser roles: <the ticket'"'"'s Roles: line> | Default' '`Roles: admin, user`' 'Never infer'; do
    flat_has "$EW_REF" "$f" && ok "epic-wave: Browser checks name '$f'" || bad "epic-wave: Browser checks lack '$f'"
done
steps="$(awk '/^## Order/{o=1; next} o && /^## /{exit} o && /^[1-6]\. /{print substr($0,1,2)}' "$AGENTS/implementer.md" | tr -d '\n')"
[ "$steps" = "1.2.3.4.5.6." ] && ok "implementer: steps 1. to 6. in section Order" || bad "implementer: steps in Order: [$steps]"

# --- 6. brief labels and tools: ---------------------------------------------------------------
# The rule is general: any write to ~/.claude needs the brief's permission, not only a test with a
# real Claude Code (that test is just an example of such a write).
WRITE_RULE='Write to the Claude configuration directory only if the brief says `Write to ~/.claude: allowed`.'
for a in implementer reviewer; do
    has "$a" 'Write to ~/.claude: allowed' && ok "$a: brief label 'Write to ~/.claude'" || bad "$a: no brief label 'Write to ~/.claude: allowed'"
    grep -E '^- ' "$AGENTS/$a.md" | grep -qF -- "$WRITE_RULE" \
        && ok "$a: general rule: write to ~/.claude only when the brief allows it" \
        || bad "$a: no general rule '$WRITE_RULE' at the start of a list item"
    # GH_TOKEN comes from the plugin's SessionStart hook, not from the brief.
    has "$a" 'is set by the plugin'"'"'s `SessionStart` hook' && has "$a" '"Could not resolve to a Repository", compare `gh auth status` with `github.account`' \
        && ok "$a: GH_TOKEN from the SessionStart hook, 'Could not resolve' check kept" \
        || bad "$a: no rule about GH_TOKEN from the SessionStart hook"
    has "$a" 'gh auth token -u' && bad "$a: still has the manual GH_TOKEN=\$(gh auth token -u …) prefix" \
        || ok "$a: no manual gh auth token prefix"
done
# The qmd server of the plugin (harness/.mcp.json): its tools are mcp__plugin_worfy_qmd__*.
TOOLS='tools: Read, Grep, Glob, Bash, mcp__plugin_worfy_qmd__query, mcp__plugin_worfy_qmd__get, mcp__plugin_worfy_qmd__multi_get, mcp__plugin_worfy_qmd__status'
for a in reviewer scout; do
    [ "$(sed -n '1,/^---$/{1d;/^---$/d;p;}' "$AGENTS/$a.md" | grep '^tools:')" = "$TOOLS" ] \
        && ok "$a: tools: is the plugin qmd list" || bad "$a: tools: changed"
done
# The code map (bin/code-map): the scout reads it before the code and describes again only the stale
# folders; `code-map put` is its one write.
scout_order="$(awk '/^Order of work:/{s=1; next} s && /^$/{exit} s' "$AGENTS/scout.md" | tr '\n' ' ' | tr -s ' ')"
first_step="${scout_order%% 2. *}"
for p in '1. **The code map before the code.**' 'first run `${CLAUDE_PLUGIN_ROOT}/bin/code-map stale -C <repository>`' \
    'Read the map (`code-map path -C <repository>` prints where it lies)' 'take every folder that is not stale from it as it stands' \
    'Read the code only of the stale folders and of the folders the question needs that the map lacks, and rewrite only those: `code-map put <folder> -C <repository>`' \
    'Do not rewrite a folder that is not stale.'; do
    if printf '%s' "$first_step" | grep -qF -- "$p"; then ok "scout, first step of the order of work: '$p'"
    else bad "scout, first step of the order of work: no '$p'"; fi
done
for p in 'You edit no files of the repository and run no stack; your one write is the code map (step 1).' \
    'any writes other than `code-map put`'; do
    tr '\n' ' ' <"$AGENTS/scout.md" | tr -s ' ' | grep -qF -- "$p" && ok "scout: '$p'" || bad "scout: no '$p'"
done
sed -n '1,/^---$/{1d;/^---$/d;p;}' "$AGENTS/scout.md" | grep '^description:' \
    | grep -qF 'Edits no repository files and does not review; its one write is the code map outside the repository (`${CLAUDE_PLUGIN_ROOT}/bin/code-map put`).' \
    && ok "scout: the description names code-map put as its one write" || bad "scout: the description does not name code-map put as its one write"
[ -x "$ROOT/bin/code-map" ] && ok "scout: bin/code-map exists" || bad "scout: bin/code-map is missing"
sed -n '1,/^---$/{1d;/^---$/d;p;}' "$AGENTS/implementer.md" | grep -q '^tools:' && bad "implementer: got a tools: line" \
    || ok "implementer: no tools: line (all tools, as before)"

# --- 7. No Cyrillic in the agents -------------------------------------------------------------
# Profile placeholders, the rules.md headings and the lens names are English or the project's own
# (Profile contract); bin/profile prints the old Russian forms in English. The gate verdict lines are
# English and quoted as the gate prints them.
for a in $ALL; do
    left="$(perl -CSD -ne 'print "$.: $_" if /\p{Cyrillic}/' "$AGENTS/$a.md")"
    [ -z "$left" ] && ok "$a: no Cyrillic" || bad "$a: Cyrillic:"$'\n'"$left"
done
IM_FLAT="$(tr '\n' ' ' <"$AGENTS/implementer.md" | tr -s ' ')"
for p in 'After the gate, `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>; echo "EXIT=$?"`.' \
    'What is green is defined in the common rules, section `Evidence before "green"`.' \
    'Exit `127`: node is not on PATH; neither gate nor verify ran'; do
    [[ "$IM_FLAT" == *"$p"* ]] && ok "implementer: reads the gate verdict from bin/verify: $p" || bad "implementer: gate verdict rule missing: $p"
done
# Rules for writing in one language belong to the user's own rules file, not to the agents.
# The check is lexical. It refuses the old "## Terms" section and any sentence where a verb of
# writing or speaking (write, answer, report, keep, stay, translate…) is followed, within the same
# sentence, by "in <a natural language or a script>": "Write engineering terms in English",
# "terms stay in Latin", "Writing in Russian". Words about encodings or the plugin itself
# ("Latin-1 bytes", "an English-only plugin", "a German umlaut in a path") pass. A language rule
# worded without such a verb passes too: the guard catches the usual forms, not every one.
lang_rule() { # stdin: text (LF or CRLF lines); prints "<line>: <text>" of each line with a language rule
    perl -CSD -ne 's/\r$//; print "$.: $_" if /^## Terms$/ || /\b(?:writ\w*|answer\w*|repl(?:y|ies|ied)|report\w*|respond\w*|speak\w*|spoken|keep\w*|kept|stay\w*|translat\w*)\b[^.\n]{0,80}?\bin (?:the )?(?:Russian|English|Ukrainian|Belarusian|German|French|Spanish|Chinese|Japanese|Cyrillic|Latin)\b(?!-)/i'
}
# The guard itself: phrases it must refuse and phrases it must let through.
for p in 'Write engineering terms in English, in Latin script, even when the report is in another language.' \
    'Writing in Russian: the term stays in Latin.' 'Reports are written in Russian.' 'Answer the user in English.' \
    'Working terms are kept in Latin script.' '## Terms' $'## Terms\r'; do
    [ -n "$(printf '%s\n' "$p" | lang_rule)" ] && ok "guard refuses: $p" || bad "guard lets through a language rule: $p"
done
for p in 'Read the file as Latin-1 bytes when it is not UTF-8.' 'This is an English-only plugin.' \
    'A German umlaut in a path is kept as it is.' 'Substitute them, do not translate them.' \
    'Write the report in language.reports of the profile.'; do
    [ -z "$(printf '%s\n' "$p" | lang_rule)" ] && ok "guard lets through: $p" || bad "guard refuses a phrase that is not a language rule: $p"
done
for a in $ALL; do
    hit="$(lang_rule <"$AGENTS/$a.md" | head -n 1)"
    [ -z "$hit" ] && ok "$a: no rule for writing in one language" || bad "$a: a rule for writing in one language: $hit"
done

# --- 8. reviewer: checks for a broken local build and a feature-flag leak, scope by the diff ---
#. The text is wrapped, so a phrase is looked up in the file with its line
# breaks folded into spaces.
flat() { tr '\n' ' ' <"$AGENTS/$1.md" | tr -s ' '; }
has_flat() { flat "$1" | grep -qF -- "$2"; } # $1 = agent, $2 = literal text
rv() { if has_flat reviewer "$2"; then ok "reviewer: $1"; else bad "reviewer: $1 — no '$2'"; fi; }
rv "broken local build: environment variables" 'renames or adds an environment variable'
rv "broken local build: where secrets are read" 'reads secrets from another place'
rv "broken local build: ports" 'moves a port'
rv "broken local build: a new required script" 'adds a script that has to be run before'
rv "an ordinary new dependency is not a finding" 'a dependency the package manager installs the usual way is not a finding'
rv "leak from behind a feature flag or an internal check" 'leaks from behind its feature flag or an internal-only check'
rv "no unfinished research" '**No unfinished research.**'
rv "no unfinished research: read the other side of the call" 'read it before you conclude'
rv "intended breakage is not a finding" '**Intended breakage is not a finding.**'
rv "intended breakage: the ticket on the base branch, the spec or the brief says so" \
    '"Intended" means stated in the ticket as it reads on the base branch (`git show <base>:<ticket path>`), in the epic'"'"'s spec or in the brief'
rv "intended breakage: a guess from the diff or a commit message does not count" \
    'in the brief — not guessed from the diff or from a commit message.'
rv "intended breakage: a line the diff adds to the ticket does not count" \
    'A line the diff itself adds to the ticket, to its result section for example, does not make a removal intended: the implementer writes there.'
rv "intended breakage: without such a statement the removal is a finding" \
    'With no such statement to read, the removal is a finding as usual.'
rv "intended breakage: the two exceptions are findings" 'Two exceptions, where it is still a finding:'
rv "intended breakage, exception 1: underestimated consequences" 'underestimated the consequences — the finding says what was underestimated'
rv "intended breakage, exception 2: malicious or harmful" 'looks malicious or harmful — the finding says how'
rv "scope: the change, three kinds of finding" '**Scope — the change, not the code around it.** A finding is about one of three things:'
rv "scope: added, changed and removed lines" '- a line the diff adds, changes or removes; removed lines are part of the diff'
rv "scope: an unmet item of the ticket" '- an item of the ticket the change leaves unmet;'
rv "scope: evidence that does not hold" \
    '- evidence that does not hold: a claim of the implementer'"'"'s report, an attached screenshot or command output that does not show what is claimed, screenshots of a UI ticket that could not be taken'
rv "scope: an unchanged line the change breaks is in scope" \
    'An unchanged line that the change breaks — a caller of a function whose behaviour moved — is in scope too: the finding names the changed line that breaks it.'
rv "scope: an old defect goes on the 'outside the diff' line, without a severity" \
    'one the change neither causes nor was asked to fix, is not a finding: it goes on a separate "outside the diff: …" line, without a severity.'
rv "answer format has the 'outside the diff' line" '"outside the diff: `path:line` — <an old defect next to the change>"'
rv "the question about what the change removed is kept" 'what did the change remove.**'
rv "answer format: under the lens implementer's report the verdict line comes first" \
    'Answer format — no more than 30 lines (under the lens implementer'"'"'s report the verdict line comes first, before every line below: the findings, what you ran, what you could not verify; see that lens):'
# The borrowed rules name their source: project, file and commit (spec of worfy-review, owner's decision 1).
THERMOS_SOURCE='Source: Thermos, `thermos/skills/thermo-nuclear-review/SKILL.md`, commit `ccb5507cec1546dc88135c1139c811e6c59115ba`'
rv "the borrowed rules name Thermos, the file and the commit" "$THERMOS_SOURCE"

# No word written wholly in capitals: such pressure gives newer models false alarms. A word here is
# a run of four or more capital Latin letters; the allowed ones are names of the protocol, of files and
# of environment variables (the temporary HOME recipe: HOME, USERPROFILE, HARNESS_HOME, EVAL_HARNESS_HOME,
# CLAUDE_GATE_CONFIG; the format of tickets and Code stories, bin/TICKETS.md).
CAPS_ALLOWED='VERIFIED REJECTED NARROW EARLY REWORK EXIT JSON CLAUDE PLUGIN ROOT AGENTS TOKEN SKILL HOME USERPROFILE HARNESS EVAL GATE CONFIG TICKETS'
caps="$(CAPS_ALLOWED="$CAPS_ALLOWED" perl -ne 'BEGIN { %ok = map { $_ => 1 } split " ", $ENV{CAPS_ALLOWED} }
    while (/(?<![A-Z])([A-Z]{4,})(?![A-Z])/g) { print "$.: $1\n" unless $ok{$1} }' "$AGENTS/reviewer.md")"
[ -z "$caps" ] && ok "reviewer: no word of four or more capital letters outside the allowed names" \
    || bad "reviewer: words in capitals:"$'\n'"$caps"

# --- 9. reviewer: the lens "simplification" ---------------------------
# Lens descriptions live in reviewer.md, in the section "Lens descriptions". Every sentence of the
# lens is looked up inside its own section, so a rule that moves out of the section fails the check too.
rv "a lens is read by its description, and by its name without one" \
    'What a lens looks for is in the section "Lens descriptions" below, when the lens is described there; a lens without a description is read by its name.'
line_of() { grep -nxF -- "$1" "$AGENTS/reviewer.md" | head -n 1 | cut -d: -f1; }
descriptions="$(line_of '## Lens descriptions')" lens_at="$(line_of '### Lens: simplification')"
# The first level-2 heading after "Lens descriptions" (none when that section ends the file).
next_h2="$(awk -v d="${descriptions:-0}" 'NR > d && /^## / { print NR; exit }' "$AGENTS/reviewer.md")"
[ -n "$descriptions" ] && [ -n "$lens_at" ] && [ "$descriptions" -lt "$lens_at" ] && { [ -z "$next_h2" ] || [ "$lens_at" -lt "$next_h2" ]; } \
    && ok "reviewer: 'Lens: simplification' is inside 'Lens descriptions'" \
    || bad "reviewer: no '### Lens: simplification' inside '## Lens descriptions' (lines: [$descriptions] [$lens_at] [$next_h2])"
# section HEADING: the text under that heading, up to the next heading of any level.
section() { awk -v h="$1" '$0 == h { s = 1; next } s && /^##* / { exit } s' "$AGENTS/reviewer.md"; }
in_text() { printf '%s\n' "$1" | tr '\n' ' ' | tr -s ' ' | grep -qF -- "$2"; } # $1 = text, $2 = literal sentence
# sentences TEXT WHERE [whole]: every line "label :: sentence" on stdin must be in TEXT; with
# `whole`, the sentences in their order, joined by spaces, must also be all of TEXT.
sentences() {
    local line all=""
    while IFS= read -r line; do
        if in_text "$1" "${line#* :: }"; then ok "reviewer, $2: ${line%% :: *}"; else bad "reviewer, $2: ${line%% :: *} — no '${line#* :: }'"; fi
        all="${all:+$all }${line#* :: }"
    done
    [ "${3:-}" = whole ] || return 0
    [ "$(printf '%s\n' "$1" | tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//')" = "$all" ] \
        && ok "reviewer, $2: nothing but these sentences, in this order" || bad "reviewer, $2: the text is not exactly these sentences in this order"
}
sentences "$(section '## Lens descriptions')" "lens descriptions" <<'EOF'
the general rules hold for every lens :: The rules above — the scope, the rules of evidence, the answer format — hold for every lens.
a description adds what the lens looks for and leaves out :: A description below adds what its lens looks for and what it leaves out.
a description goes by the lens name :: A description applies to the lens of that name, whether a skill assigns it or the profile's `review.lenses` lists it; a lens that has no description here is read by its name.
EOF
LENS="$(section '### Lens: simplification')"
sentences "$LENS" "lens simplification" <<'EOF'
the question of the lens :: The question of the lens: what in the diff can be deleted, reused or made simpler while the behaviour stays the same. Look for:
a restructuring that makes code disappear :: - **A restructuring that makes code disappear.** Another arrangement of the change, with the same behaviour, after which a branch, a mode, a layer or a wrapper is no longer needed. Complexity that only moves to another place does not count.
thin wrappers and identity functions :: - **Thin wrappers and identity functions.** A function, a class or a type that only passes its input on and adds nothing: no check, no conversion, no clearer name for the caller.
types looser than the code needs :: - **Types looser than the code needs.** A type cast, `any` or `unknown` where the real type is known; an optional field or parameter that every caller sets, or that none sets.
logic in the wrong layer :: - **Logic in the wrong layer.** Feature logic added to a shared path, or an implementation detail that shows through an interface, when the module that owns the concept already exists.
a repeat of an existing helper, with its path :: - **A repeat of a helper that already exists.** The finding gives the path to the existing helper.
delete :: - **Delete.** Dead code, an option nobody sets, a feature nobody asked for.
the standard library or an installed dependency :: - **Take it from the standard library or an installed dependency.** Code written by hand although the language, its standard library, the platform or a package the project already installs offers the same; and the reverse, a package brought in to save a handful of lines.
not needed now :: - **Not needed now.** Generality with a single case behind it: an interface only one class implements, a parameter that always gets the same value, an extension point for a case that does not exist yet.
merge :: - **Merge.** Pieces of code that differ only in a detail, where an edit to one has to be repeated in the others.
split by task, not by length :: - **Split by task.** A function that mixes tasks which have nothing to do with each other. The parts follow the tasks: the number of lines is no reason to cut, and a helper cut out only so that its caller looks shorter is itself a thin wrapper.
three filters :: Three filters, each of which takes a suggestion out of the findings:
the lens keeps the scope rule :: The lens stays inside the scope rule above: it asks about lines the diff adds or changes. Code the diff did not touch that could be simpler goes on the "outside the diff: …" line.
EOF
# Every filter is checked on its own text: a sentence that moves under another filter fails, and so
# does a sentence added to a filter.
filter() { printf '%s\n' "$LENS" | awk -v n="$1." '/^[0-9]+\. / { cur = $1 } /^$/ { cur = "" } cur == n'; }
sentences "$(filter 1)" "lens simplification, filter 1" whole <<'EOF'
nothing to point at, no finding :: 1. **A suggestion with nothing to point at is not a finding.**
a finding shows what it rests on :: A finding of this lens shows what it rests on: the line, and with it the input that never arrives, the caller that does not exist, the second copy, or the existing helper with its path.
without that nothing is written, not even a question :: A suggestion that rests on nothing of the kind — "this could be cleaner", a name or a style you would choose differently — is not written at all, not even as a question: here the lens is stricter than the general rule of evidence.
EOF
sentences "$(filter 2)" "lens simplification, filter 2" whole <<'EOF'
a shortcut comment is the author's decision :: 2. **A `shortcut:` comment records the author's decision; it is not a finding.**
the form of the comment :: An author who simplifies knowingly marks the code with a comment of this form, in the comment syntax of the language: `shortcut: <limit>, <when to redo>`.
the two parts of the comment :: `<limit>` is what the simple code does not handle; `<when to redo>` is the condition under which it has to be replaced.
an example whose limit is what the code does not handle :: Example: `// shortcut: no more than two formats, redo when a third format appears`.
the marked code is not reported as a simplification :: For the code such a comment marks: do not report it as a simplification, and do not propose to build what the comment postpones.
any other defect in the marked code is reported :: Any other defect in that code is reported as usual.
a comment without a limit or a condition decides nothing :: The filter has two limits. A comment without a limit or without a condition (`shortcut: fix later`) decides nothing: the code under it is reviewed as usual.
a condition the diff already meets is a low finding :: And when the diff itself already meets the condition, that is a `[low]` finding, never a higher one: it names the line that meets it.
EOF
sentences "$(filter 3)" "lens simplification, filter 3" whole <<'EOF'
outside the ticket's files, a proposal for a new ticket :: 3. **A restructuring outside the ticket's files is a proposal for a new ticket, not a blocking finding.**
the ticket's files :: The ticket's files are those of its trail section (`tickets.trail_section` of the profile); with no ticket, the files the diff changes.
written as a low finding, never higher :: A simplification that needs edits outside them is written as `path:line: [low] new ticket: <what to restructure, in which files>` — never as `[high]` or `[med]`.
EOF
steps="$(printf '%s\n' "$LENS" | awk '/^[0-9]+\. /{print substr($0,1,2)}' | tr -d '\n')"
[ "$steps" = "1.2.3." ] && ok "reviewer, lens simplification: the filters are items 1. to 3. of the section" \
    || bad "reviewer, lens simplification: numbered items of the section: [$steps]"
# The sources close the section: project, file, commit and licence of each, and what was taken from
# it (spec of worfy-review, owner's decision 1). The paragraph is nothing but these three sentences.
sentences "$(printf '%s\n' "$LENS" | awk 'BEGIN { RS = "" } { p = $0 } END { print p }')" "the last paragraph of lens simplification" whole <<'EOF'
names Thermos, the file, the commit, the licence and what was taken :: Source: Thermos, `thermos/skills/thermo-nuclear-code-quality-review/SKILL.md`, commit `ccb5507cec1546dc88135c1139c811e6c59115ba` of `cursor/plugins` (MIT, Copyright (c) 2026 Cursor) — the restructuring that makes code disappear, thin wrappers, loose types, logic in the wrong layer and the repeat of an existing helper.
names ponytail, the files, the commit, the licence and what was taken :: Source: ponytail, `skills/ponytail-review/SKILL.md` and `skills/ponytail/SKILL.md`, commit `9cc65d03aa2da1db7121b912d03596409ee340b8` of `DietrichGebert/ponytail` (tag v5.1.0; MIT, Copyright (c) 2026 DietrichGebert) — delete, the standard library, not needed now, merge and split; the first filter and the `shortcut:` comment.
says what is reworded and what is taken as it is :: The rules are reworded, not copied: taken as they are only the marker `shortcut:` and the category names delete, merge and split. The third filter is this project's own rule.
EOF
# --- 10. implementer: the smallest complete change ---------------------
# Step 4 of section Order: the order of options, the two rules before the edit, what is never cut,
# the `shortcut:` comment and the script that lists such comments; the source and its licence
# close the section. Sentences are looked up in the section with line breaks folded into spaces.
ORDER="$(awk '/^## Order/{o=1; next} o && /^## /{exit} o' "$AGENTS/implementer.md")"
im() { if in_text "$ORDER" "$2"; then ok "implementer, Order: $1"; else bad "implementer, Order: $1 — no '$2'"; fi; }
im "step 4 is the smallest complete change, after the failing test" \
    "4. Implementation inside the ticket's trail: the smallest change that does the whole ticket. It comes after step 3 — the failing test stays first — and it never drops an item of the ticket's list of what \"done\" means."
im "before the edit: every place the change has to reach" \
    '- Before the edit, list every place the change has to reach: callers, tests, fixtures, configuration, exports.'
im "a bug: grep every caller, fix once in the shared code" \
    '- For a bug, grep every caller of the function you change and fix the cause once, in the shared code.'
im "the order of options is introduced" '- Then take the first of these options that solves the whole task:'
# The six options are a nested list: indented, so the check of steps 1. to 6. above still sees only
# the steps of Order. Each option is checked on its own line, in its place.
options="$(printf '%s\n' "$ORDER" | grep -E '^ +[1-6]\. ' | sed -E 's/^ +//')"
want_options='1. Nothing: the task does not need this code.
2. Code the repository already has — a helper, a component, a pattern; use it the way the code around it does.
3. The standard library or a feature of the platform.
4. A dependency the project already installs; a new dependency for a few lines is not an option.
5. One line that a reader understands at a glance.
6. The least new code that works.'
[ "$options" = "$want_options" ] && ok "implementer, Order: the six options of step 4, indented, in their order" \
    || bad "implementer, Order: the six options:"$'\n'"$options"
im "what is never cut" \
    '- Never cut, whatever the size of the change: checks of input at a trust boundary, error handling that keeps data from being lost, security, accessibility, anything the ticket asks for.'
im "the shortcut comment and its form" \
    '- A simplification with a known limit gets a comment in the comment syntax of the language: `shortcut: <limit>, <when to redo>` — what the simple code does not handle, then the condition under which it has to be replaced.'
im "a comment without the condition is incomplete" \
    'A comment without the part after the comma is incomplete: nobody will know when to redo the code.'
im "the script that lists the comments" \
    '`${CLAUDE_PLUGIN_ROOT}/bin/shortcut-ledger` lists the `shortcut:` comments of a work tree and marks the incomplete ones `no-trigger`.'
im "the source: ponytail, the files, the commit and what was taken" \
    'Source of step 4: ponytail, `skills/ponytail/SKILL.md` and `skills/ponytail-debt/SKILL.md`, commit `9cc65d03aa2da1db7121b912d03596409ee340b8` of `DietrichGebert/ponytail` (tag v5.1.0) — the order of options, the list of places before the edit, the rule for a bug, what is never cut, the `shortcut:` comment and the `no-trigger` mark.'
im "what is reworded and why the licence goes with it" \
    'The rules are reworded; the marker `shortcut:` and the mark `no-trigger` are taken as they are. The order of options follows the source closely, so its licence goes with it — `LICENSE` of the source at that commit:'
# The licence is the source's LICENSE at that commit, whole, as the last block of the section.
licence="$(printf '%s\n' "$ORDER" | awk '/^```text$/{b=1; t=""; next} b && /^```$/{b=0; last=t; next} b{t = t $0 "\n"} END{printf "%s", last}')"
MIT_PONYTAIL='MIT License

Copyright (c) 2026 DietrichGebert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.'
[ "$licence" = "$MIT_PONYTAIL" ] && ok "implementer, Order: the full MIT licence of ponytail, with its copyright line" \
    || bad "implementer, Order: the licence block is not the MIT licence of ponytail:"$'\n'"$licence"
last_line="$(printf '%s\n' "$ORDER" | grep -v '^$' | tail -n 1)"
[ "$last_line" = '```' ] && ok "implementer, Order: the licence closes the section" || bad "implementer, Order: the section ends with [$last_line], not the licence block"
# The script the text names is in harness/bin.
[ -x "$ROOT/bin/shortcut-ledger" ] && ok "implementer: bin/shortcut-ledger exists" || bad "implementer: bin/shortcut-ledger is missing"

# --- 11. implementer: only its own e2e files -----------------------
# Step 5 of section Order has a paragraph of its own on e2e tests, and the whole paragraph hangs on
# the condition: a project whose profile has no `commands.e2e` gets no e2e rule. The implementer
# runs the e2e files its ticket touches; the full suite is CI's (the files the diff asks for on the PR head, all of them on a push to the main branch), or the orchestrator's
# gate full before the merge when the profile asks for one; repeats and CPU load only on the ticket's demand; the lock comes from the profile's rules.
STEP5="$(printf '%s\n' "$ORDER" | awk '/^5\. /{s=1} /^6\. /{exit} s')"
E2E="$(printf '%s\n' "$STEP5" | awk 'BEGIN { RS = "" } /only[ \n]+the[ \n]+e2e[ \n]+files[ \n]+the[ \n]+ticket[ \n]+touches/ { print; exit }')"
if [ -z "$E2E" ]; then
    bad "implementer, step 5: no paragraph with 'only the e2e files the ticket touches'"
else
    ok "implementer, step 5: a paragraph of its own on e2e files"
    E2E_FLAT="$(printf '%s\n' "$E2E" | tr '\n' ' ' | tr -s ' ' | sed -E 's/^ +//')"
    case "$E2E_FLAT" in
        'E2e tests, if the profile sets `commands.e2e`: '*) ok "implementer, step 5: the e2e paragraph opens with 'if the profile sets \`commands.e2e\`'" ;;
        *) bad "implementer, step 5: the e2e paragraph does not open with its condition: [$E2E_FLAT]" ;;
    esac
    e2e() { if in_text "$E2E" "$2"; then ok "implementer, step 5, e2e: $1"; else bad "implementer, step 5, e2e: $1 — no '$2'"; fi; }
    e2e "only the files the ticket adds, changes or names in its tests, with the exit code" \
        'run only the e2e files the ticket touches — the ones it adds or changes and the ones its tests section names — with `<commands.e2e> <files>; echo "EXIT=$?"`.'
    e2e "the whole suite is CI's — the files the diff asks for on the PR head, all of them on a push to the main branch — or the orchestrator's gate full when the profile asks for one" \
        'The whole e2e suite is not yours to run: CI on the PR head runs the e2e files the diff asks for (or all of them, as the project'"'"'s rules say), every push to the main branch runs them all, and the project'"'"'s final CI check (for example `ci-ok`) is the merge condition; or the orchestrator runs the suite in `gate full` before the merge when `workflow.merge_gate` asks for one.'
    e2e "repeats and CPU load only when the ticket asks" \
        'Repeats (`--repeat-each`) and CPU load — only when the ticket'"'"'s list of what "done" means asks for them.'
    e2e "the lock as the profile's rules say" 'The e2e lock, if the project has one, is described in the profile'"'"'s `rules.md`.'
    e2e "no commands.e2e, no rule" 'A profile without `commands.e2e` has no rule here.'
fi

# --- 11a. implementer: the e2e lock waits 2 min at most, then the files are deferred ----------
# The orchestrator's gate full holds the e2e lock for about 12 min, longer than the 5 min an
# agent's prompt cache lives. The implementer waits for the lock at most 2 min, in the same Bash
# command; not taken — the command prints `e2e: deferred to gate full: <files>`, exits non-zero and
# runs nothing, the line goes into not_verified, and the report never calls those files green.
s5() { if in_text "$STEP5" "$2"; then ok "implementer, step 5, e2e lock: $1"; else bad "implementer, step 5, e2e lock: $1 — no '$2'"; fi; }
s5 "wait at most 2 min, in the same Bash command" 'wait for it at most 2 min, in the same Bash command as your e2e run'
s5 "not taken: the deferred line into not_verified, never green" \
    'it prints `e2e: deferred to gate full: <files>` and exits with code 75. Put that line into `not_verified` with its reason; the report never calls those e2e files green.'
# The command itself, run as written in each shell on a lock in a temporary folder, with the 2 min cut to 1 s. What the
# lock library does with its holders: test/contract/e2e-lock.test.ts.
LOCK_BLOCK="$(printf '%s\n' "$STEP5" | awk '/^ *```bash/{b=1; t=""; next} b && /^ *```/{b=0; if (t ~ /<workflow\.e2e_lock>/) { printf "%s", t; exit } next} b {sub(/^ +/, ""); t = t $0 "\n"}')"
if [ -z "$LOCK_BLOCK" ]; then
    bad "implementer, step 5: no bash block with <workflow.e2e_lock>"
else
    LW="$T/lock world"; mkdir -p "$LW"
    echo 'console.log("RAN", process.argv[2]); process.exit(7)' >"$T/e2e-stub.cjs"
    LOCK_SHELLS="bash"; command -v zsh >/dev/null 2>&1 && LOCK_SHELLS="bash zsh"
    [[ "$LOCK_BLOCK" == *' --wait 120 -- '* ]] && ok "implementer, step 5: the lock is waited for 120 s" || bad "implementer, step 5: no --wait 120 in [$LOCK_BLOCK]"
    LB="${LOCK_BLOCK//<workflow.e2e_lock>/$LW/lock}"; LB="${LB//<files>/test/e2e/a.spec.ts}"
    LB="${LB//<commands.e2e>/node $T/e2e-stub.cjs}"; LB="${LB//--wait 120/--wait 1}"
    # lock_case <shell> → $lout, what the command printed, its EXIT= line included
    lock_case() {
        if [ "$1" = zsh ]; then set -- "zsh -f"; fi
        lout="$(CLAUDE_PLUGIN_ROOT="$ROOT" WAVE_GATE_LOCK_POLL_S=0.1 $1 -c "$LB" 2>&1)"
    }
    for sh in $LOCK_SHELLS; do
        mkdir "$LW/lock"
        lock_case "$sh"
        [[ "$lout" == *'e2e: deferred to gate full: '*'test/e2e/a.spec.ts'*'EXIT=75' && "$lout" != *RAN* ]] && [ -d "$LW/lock" ] \
            && ok "$sh: a held e2e lock — the wait ends, the deferred line, exit 75, nothing run, the lock left to its holder" \
            || bad "$sh: a held e2e lock: [$lout]"
        rmdir "$LW/lock"
        lock_case "$sh"
        [[ "$lout" == *'RAN test/e2e/a.spec.ts'*'EXIT=7' && "$lout" != *deferred* ]] && [ ! -e "$LW/lock" ] \
            && ok "$sh: a free e2e lock — the command runs, its exit code comes back, the lock is released" \
            || bad "$sh: a free e2e lock: [$lout]"
        mkdir "$LW/lock"; touch -t 202001010000 "$LW/lock"
        lock_case "$sh"
        [[ "$lout" == *'abandoned, removed'*'RAN test/e2e/a.spec.ts'*'EXIT=7' ]] && [ ! -e "$LW/lock" ] \
            && ok "$sh: an e2e lock older than 30 min, left without a holder — taken over, the command runs" \
            || bad "$sh: an e2e lock older than 30 min: [$lout]"
        rmdir "$LW/lock" 2>/dev/null
    done
fi

# --- 11b. implementer: the finish is the PR and a green gate fast, then nothing to wait for ----
# Waiting for CI kept implementers idle past their prompt cache: the orchestrator waits for CI after
# the report, the implementer reads the PR's CI once and stops.
STEP6="$(printf '%s\n' "$ORDER" | awk '/^6\. /{s=1; print; next} s && /^[^ ]/{exit} s')"
s6() { if in_text "$STEP6" "$2"; then ok "implementer, step 6: $1"; else bad "implementer, step 6: $1 — no '$2'"; fi; }
s6 "pr-green-ci: the PR and a green step 5, then nothing to wait for" \
    '`workflow.finish: "pr-green-ci"` — a PR and a green step 5 (gate fast); after the PR you wait for nothing.'
s6 "no CI read, no gh run watch, no polling" \
    'Do not wait for CI: no `gh run watch`, no `gh pr checks`, no `gh run list`, and no second `mergeStateStatus` or `mergeable` call.'
s6 "one mergeStateStatus check, DIRTY — rebase and push" \
    'Check `gh pr view <N> --json mergeStateStatus --jq .mergeStateStatus; echo "EXIT=$?"` once: with `DIRTY` CI does not start — rebase onto the base and push your branch with a lease'
s6 "the finish is the open PR, without reading CI" \
    'That one check is all you read of the PR: you do not read its CI.'
s6 "the report says who waits for CI" \
    '`ci: not awaited — the orchestrator waits for <check>`, where `<check>` is the profile'"'"'s `workflow.ci_check`'
s6 "a brief line that asks to wait for CI does not apply" \
    'A brief line that asks you to wait for CI does not apply — "wait for CI", "to green CI", "to an open PR with green CI", "poll gh pr checks", "do not end your turn while checks are pending": you finish on the open PR all the same, and the first line of `not_verified` says so'
in_text "$STEP6" 'Then read the PR'"'"'s CI once' && bad "implementer, step 6: still reads the PR's CI once" \
    || ok "implementer, step 6: no CI read after the PR"
# No CI wait anywhere in the finish: `gh run watch` and `--watch` appear only inside the ban itself.
left="$(printf '%s\n' "$STEP6" | tr '\n' ' ' | tr -s ' ' | sed 's/no `gh run watch`//g' | grep -oE 'gh run watch|--watch')"
[ -z "$left" ] && ok "implementer, step 6: no gh run watch or --watch outside the ban" \
    || bad "implementer, step 6: a CI wait is still in the finish: [$left]"
# Polling in words is a wait too: "repeat the check every 60 s", "poll until it passes". The brief
# lines the finish makes void are quoted there, so the quote is left out of the scan.
left="$(printf '%s\n' "$STEP6" | tr '\n' ' ' | tr -s ' ' | sed 's/"poll gh pr checks"//g' | grep -oiE 'every [0-9]+ ?(s|sec|seconds?|min|minutes?)\b|\bpoll(s|ing)?\b|until [^.]*pass|repeat (the|it|this)[^.]*(check|read|call)')"
[ -z "$left" ] && ok "implementer, step 6: no polling in words" || bad "implementer, step 6: polling in words: [$left]"
s6 "the report calls CI neither green nor red" \
    'The report does not call CI green or red;'
in_text "$STEP6" 'CI is waited for as above' && bad "implementer, step 6: still says CI is waited for" \
    || ok "implementer, step 6: no 'CI is waited for'"
# Steps 1–8 of skill ship-ticket are the implementer's steps too, and step 8 waits for CI: the finish says that wait is not the implementer's.
s6 "the CI wait of ship-ticket step 8 is not the implementer's" \
    'The CI wait of skill `/worfy:ship-ticket`, step 8, is the main session'"'"'s and the orchestrator'"'"'s, not yours.'

STEP8_TEXT="$(cat "$ROOT/skills/ship-ticket/step-8-pr-and-ci.md")"
in_text "$STEP8_TEXT" 'An implementer agent (`worfy:implementer`) reads no CI and does not wait here: its finish is the PR, one `mergeStateStatus` check and its report, without reading CI' \
    && ok "ship-ticket step 8: the CI wait is not the implementer's" || bad "ship-ticket step 8: no line that the implementer does not wait for CI"
in_text "$(cat "$EW_REF")" 'The implementer does not wait for CI: after its report the orchestrator waits for the project'"'"'s final CI check (for example `ci-ok`) on the PR head, the Pipeline stage `ci`.' \
    && ok "epic-wave: the orchestrator waits for CI after the implementer's report" || bad "epic-wave: no line that the orchestrator waits for CI after the implementer's report"

# The definition's own lines, which skill_text replaces by the step files: the description and the two pointers.
RAW_IM="$ROOT/agents/implementer.md"
sed -n '/^---$/,/^---$/p' "$RAW_IM" | grep '^description:' | grep -qF 'green CI' \
    && bad "implementer.md: the description still promises green CI" || ok "implementer.md: the description promises no green CI"
grep -F 'skills/ship-ticket/implementer-e2e.md` when' "$RAW_IM" | grep -qF '2 min at most' \
    && ok "implementer.md: the e2e pointer names the 2-min lock bound" || bad "implementer.md: the e2e pointer has no '2 min at most'"
grep -F 'skills/ship-ticket/implementer-finish.md` at this step' "$RAW_IM" | grep -qF 'after the PR you wait for nothing' \
    && ok "implementer.md: the finish pointer says nothing is waited for after the PR" || bad "implementer.md: the finish pointer has no 'wait for nothing'"
# 1: epic-wave section 3 waits for the head's CI before the review mark and the verifier.
EW3="$(awk '/^## 3\. /{s=1} s && /^## 4\. /{exit} s' "$EW_REF")"
in_text "$EW3" '**First the CI of the head.** With `pr-green-ci` and `agent-review` after `ci` the orchestrator waits for CI on the PR head with the CI wait block of section 4 before `review pending` and the verifier' \
    && ok "epic-wave section 3: the CI of the head is waited for before the verifier" || bad "epic-wave section 3: no wait for the head's CI before the verifier"
in_text "$EW3" 'Red CI goes to a rework round (below) or to the project'"'"'s quarantine rule, without a verifier:' \
    && ok "epic-wave section 3: red CI — a rework round or the quarantine rule" || bad "epic-wave section 3: red CI lost the quarantine rule"
in_text "$EW3" 'With `F workflow.ci` `batch` this step does not exist.' \
    && ok "epic-wave section 3: no CI wait with batch" || bad "epic-wave section 3: the CI wait does not leave out batch"
in_text "$EW3" '`CI=pending` the verifier still sees is not a finding and not a reason for `REJECTED`' \
    && ok "epic-wave section 3: a pending CI is no REJECTED" || bad "epic-wave section 3: no rule for a verifier's CI=pending"
first_wait="$(printf '%s\n' "$EW3" | grep -nF '**First the CI of the head.**' | head -n 1 | cut -d: -f1)"
first_verifier="$(printf '%s\n' "$EW3" | grep -nF 'For every returned report' | head -n 1 | cut -d: -f1)"
[ -n "$first_wait" ] && [ -n "$first_verifier" ] && [ "$first_wait" -lt "$first_verifier" ] \
    && ok "epic-wave section 3: the CI wait comes before the verifier" || bad "epic-wave section 3: the CI wait [$first_wait] is not before the verifier [$first_verifier]"

# --- 11b2. implementer: tests of the touched modules, one gate fast, its launch tree ------------
# 1636 gate runs over 686 implementers: step 5 ran commands.verify and then the gate, which runs the same
# lint, typecheck and tests. The implementer runs the touched modules' tests while it works and one gate
# before the PR; the orchestrator launches it in an isolation tree, where EnterWorktree is refused.
STEP5_FLAT="$(printf '%s\n' "$STEP5" | tr '\n' ' ' | tr -s ' ')"
s5b() { if in_text "$STEP5" "$2"; then ok "implementer, step 5: $1"; else bad "implementer, step 5: $1 — no '$2'"; fi; }
s5b "the unit and contract tests of the touched modules while it works, not the whole suite" \
    'While you work, run the unit and contract tests of the modules you touch — every test file of each, not the whole `commands.test`; the runs go into the report'"'"'s `commands`.'
s5b "one gate fast before the PR, and bin/verify about the tree in the same line" \
    'Before the PR, one bare gate fast and, in the same line, its answer about your tree: `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>; echo "EXIT=$?"`.'
s5b "no separate commands.verify, no second gate after a green one" \
    'The gate runs lint, typecheck and tests itself: no separate `<commands.verify>`, and no second gate run after a green one — again only after fixing a red gate.'
[[ "$STEP5_FLAT" != *'A bare check with the exit code: `<commands.verify>; echo "EXIT=$?"`, then'* ]] \
    && ok "implementer, step 5: the old verify-then-gate pair is gone" || bad "implementer, step 5: still runs commands.verify and then the gate"
WHERE="$(awk '/^## Where to work/{s=1; next} s && /^## /{exit} s' "$AGENTS/implementer.md" | tr '\n' ' ' | tr -s ' ')"
in_text "$WHERE" 'The orchestrator launches you with `isolation: "worktree"` in every round: your working directory is a fresh tree of your own, as the brief'"'"'s `Worktree:` line says' \
    && ok "implementer: the first round starts in its isolation tree" || bad "implementer: no isolation tree for the first round"
in_text "$WHERE" 'Never call `EnterWorktree`: Claude Code refuses it to a subagent started at the repository root.' \
    && ok "implementer: EnterWorktree is never called in the launch tree" || bad "implementer: no ban on EnterWorktree in the launch tree"
in_text "$WHERE" 'The branch is `tickets.branch`, never a tree of `worktree.implementer`.' \
    && ok "implementer: worktree.implementer makes no tree in the launch tree" || bad "implementer: worktree.implementer still makes the tree"
in_text "$WHERE" 'Refused (it, or an Edit there) — stop, no way around through python, sed or a heredoc in Bash: the first line of `not_verified`, and report.' \
    && ok "implementer: a refused EnterWorktree without isolation is a stop" || bad "implementer: no stop on a refused EnterWorktree"

# --- 11b3. epic-wave sections 2 and 3: no CI in the brief, one background wait, the same implementer --
EW_ALL="$(cat "$EW_REF")"
EW2="$(awk '/^## 2\. /{s=1} s && /^## 3\. /{exit} s' "$EW_REF")"
ew2() { if in_text "$EW2" "$2"; then ok "epic-wave section 2: $1"; else bad "epic-wave section 2: $1 — no '$2'"; fi; }
ew3() { if in_text "$EW3" "$2"; then ok "epic-wave section 3: $1"; else bad "epic-wave section 3: $1 — no '$2'"; fi; }
ew2 "the brief does not ask to wait for CI" \
    '**The brief does not ask for CI.** No brief line tells the implementer to wait for CI or to finish "with green CI"'
ew2 "the brief promises no e2e result; e2e comes in a rework round" \
    'The brief promises no e2e or CI result either: the implementer sees the e2e and the CI of its PR only in a rework round (section 3)'
ew2 "the first round starts with isolation worktree" \
    'the orchestrator launches every implementer, the first round too, with the Agent parameter `isolation: "worktree"`'
ew2 "the brief's first line names the launch tree" \
    'The brief'"'"'s first line names that tree and the branch: `Worktree: your launch tree (isolation "worktree") — git checkout -b <branch> <base>`'
first_brief="$(printf '%s\n' "$EW2" | awk '/^```$/{if (b) exit; b=1; next} b' | head -n 1)"
[ "$first_brief" = 'Worktree: your launch tree (isolation "worktree") — git checkout -b <branch> <base>' ] \
    && ok "epic-wave section 2: the brief template starts with the Worktree line" || bad "epic-wave section 2: the brief starts with [$first_brief]"
printf '%s\n' "$EW2" | grep -qF 'Worktree: <F worktree.implementer>' \
    && bad "epic-wave section 2: the brief still makes the tree by worktree.implementer" || ok "epic-wave section 2: no worktree.implementer tree in the brief"
ew3 "one background command per PR waits for CI, with a notification" \
    'The wait is one background command per PR — the CI wait block of section 4, started with `run_in_background: true` — so its end arrives as a notification and the orchestrator does not poll in between.'
ew3 "land --watch is not the CI wait before the verifier" \
    'Not `land --watch`: `land` takes only a `VERIFIED` PR at its verified head, and this wait comes before the verifier.'
ew3 "red CI: infra rerun, quarantine, else a rework round with the failing job" \
    'a failure of the infrastructure (a download, a GitHub error, no failing test) gets the one rerun the project'"'"'s rules allow; a flaky test goes by the quarantine rule the project names for it; any other red goes to a rework round with the brief `Rework: <epic>/<NN>, round <n> (red CI)` — the failing job, the names of the failing tests and at most 40 lines of its log.'
ew3 "a rework round goes to the same implementer through SendMessage within 1 h" \
    'goes through `SendMessage` to the same implementer when its last report came less than 1 h before this brief'
ew3 "older or unknown — a fresh implementer" \
    'Older, or a report time you do not know — a new agent `worfy:implementer` with the rework brief below, on the same branch'
ew3 "SendMessage only to agents of the Agent tool, never to a Workflow agent" \
    'The rule holds only for agents of the Agent tool: `SendMessage` to an agent of a Workflow starts a second copy of it'
in_text "$EW_ALL" 'less than 5 min before this brief' && bad "epic-wave: the 5 min SendMessage window is still there" \
    || ok "epic-wave: no 5 min SendMessage window"
grep -qF 'cacheTtl: 1h' "$ROOT/agents/implementer.md" && ok "implementer.md: the 1 h window is the agent's cache TTL" \
    || bad "implementer.md: no cacheTtl: 1h behind the 1 h window"
RW_TEXT="$(cat "$ROOT/skills/ship-ticket/implementer-rework-round.md")"
in_text "$RW_TEXT" 'a rework brief that reaches you through `SendMessage` (`Rework: <epic>/<NN>, round <n> (red CI)` after a red CI, while your last report is less than 1 h old) finds your tree as you left it — work there, on the same branch' \
    && ok "rework round: a live agent works on in its own tree and branch" || bad "rework round: no rule for a rework brief through SendMessage"

# --- 11b4. The rules of review round 1 of the change, each pinned by its own sentence ----------
# A sentence a mutant can drop without a red test is a rule nobody checks (review of worfy-dev-speed 02).
pin() { # pin <name> <file> <literal sentence>; the file's line breaks read as spaces
    if in_text "$(cat "$2")" "$3"; then ok "pin: $1"; else bad "pin: $1 — no '$3' in $2"; fi
}
IMF="$AGENTS/implementer.md"; STS="$ROOT/skills/ship-ticket"; EWF="$EW_REF"
pin "implementer: the launch tree is clean before the first edit" "$IMF" 'Before the first edit `git status --porcelain` prints nothing.'
pin "implementer: a launch directory without isolation is someone else's" "$IMF" 'A launch directory without isolation is someone else'"'"'s tree, whatever `worktree-lock status` says.'
pin "implementer: the first-round Worktree form and its base" "$IMF" '(`git checkout -b <branch> <base>`, `<base>` = `worktree.base`; a rework round: `implementer-rework-round.md`)'
pin "implementer: profile -C takes the Repository: line" "$IMF" 'If the brief names a repository (line `Repository:`), run `${CLAUDE_PLUGIN_ROOT}/bin/profile -C <that path>`'
pin "report: a brief line that asked to wait for CI is a false premise" "$STS/implementer-report.md" 'the first line is a false premise of the brief, if there was one (a brief line that asked you to wait for CI is one).'
pin "report: with pr-green-ci not_verified carries the ci line" "$STS/implementer-report.md" 'With `pr-green-ci` it also carries the line `ci: not awaited — the orchestrator waits for <check>` of the finish (`implementer-finish.md`): CI is not yours to wait for, and the line says who waits.'
pin "finish: the final CI check when the profile names none" "$STS/implementer-finish.md" '`workflow.ci_check` (worfy: `ci-ok`), or `the final CI check` when the profile names none.'
pin "finish: the brief-line answer names who waits" "$STS/implementer-finish.md" '`brief asked to wait for CI: not done, the orchestrator waits for <check>`.'
pin "rework round: a live agent works on in its tree" "$STS/implementer-rework-round.md" 'finds your tree as you left it — work there, on the same branch: rebase onto the base, fix the `Findings`, run step 5 again and push to the same branch with a lease; do not create or enter another tree.'
pin "rework round: a new agent's brief names the first round's branch" "$STS/implementer-rework-round.md" 'A rework brief that starts a new agent names the branch of the first round, and the orchestrator launches you with `isolation: "worktree"`'
pin "step 2: a launch tree stays the tree" "$STS/step-2-worktree.md" 'stay in that launch tree and skip the paragraph `parallel: worktrees` below. No second tree from `F worktree.implementer`, no `EnterWorktree`'
pin "gate codes: nothing ran is a project the gate does not cover" "$STS/implementer-gate-codes.md" 'A project the gate does not cover — `"outcome": "none"` (nothing ran), or `unverified` whose `reason` says the project is not registered — gets the check of `commands.verify`'
# What is green is defined once, in hooks/rules/common.md, which every session and subagent gets; every other place names
# that section, and none repeats the definition, or the two would drift apart. The path compared is the one git worktree
# list prints: `git rev-parse --show-toplevel` in a folder without .git inside the main checkout answers with the main
# checkout, so a comparison with it passes for a tree that is not there.
GREEN_REF='section `Evidence before "green"`'
for f in agents/implementer.md agents/reviewer.md skills/ship-ticket/SKILL.md skills/ship-ticket/step-6-gate-codes.md \
    skills/ship-ticket/implementer-gate-codes.md skills/overnight-fix-loop/SKILL.md skills/epic-wave/step-3-verification-gate.md; do
    pin "$f: what is green is the section of the common rules" "$ROOT/$f" "$GREEN_REF"
done
grep -qxF '## Evidence before "green"' "$ROOT/hooks/rules/common.md" && ok "common.md: the section the other places name is there" \
    || bad "common.md: no section 'Evidence before \"green\"'"
copies="$(find "$ROOT/agents" "$ROOT/skills" "$ROOT/hooks/rules" -name '*.md' -exec grep -lF '`"current": true`' {} + | sed "s|^$ROOT/||")"
[ "$copies" = hooks/rules/common.md ] && ok "the definition of green is in common.md alone" || bad "the definition of green is in: $copies"
toplevel="$(find "$ROOT/agents" "$ROOT/skills" "$ROOT/hooks/rules" -name '*.md' -exec grep -HnF -- '--show-toplevel` prints it' {} +)"
[ -z "$toplevel" ] && ok "no rule compares the tree with git rev-parse --show-toplevel" || bad "a rule compares the tree with --show-toplevel: $toplevel"
# The implementer and the main session read the gate verdict from bin/verify --json after the gate. Neither lists the
# exit code of a stopped gate (128 + the signal) as a rule: a stopped run is what verify answers about it.
for f in implementer-gate-codes.md step-6-gate-codes.md; do
    pin "$f: a stopped gate is what bin/verify answers" "$STS/$f" 'A gate stopped by a signal is `interrupted` once its run began; stopped earlier, it leaves the verdict of an earlier run, green only while it is `current`.'
    pin "$f: exit 127 is the one code left" "$STS/$f" 'Exit `127`: node is not on PATH; neither gate nor verify ran'
    stopped="$(grep -nwE '129|130|143|149' "$STS/$f" 2>/dev/null)"
    [ -z "$stopped" ] && ok "$f: no exit code of a stopped gate" || bad "$f: lists the exit code of a stopped gate: $stopped"
    grep -qF '[gate] green' "$STS/$f" 2>/dev/null && bad "$f: still reads the line [gate] green" || ok "$f: reads no [gate] line"
done
pin "step 6: a run that is not green is not done" "$STS/step-6-gate-codes.md" 'On any other `outcome`, or an answer about another tree, do not merge and do not call the ticket done: the work is not verified, and its `outcome` and `reason` go into the report as "not verified".'
pin "gate codes: a run that is not green goes into not_verified" "$STS/implementer-gate-codes.md" 'The work is never called green on any other answer: `red` (exit `2`) — fix it; any other `outcome`, or an answer about another tree — put it into `not_verified` with its `reason`.'
# The pointers open the file of the gate's verdict on the answer of bin/verify, not on the gate's own line: the two differ
# on a stale or an interrupted run.
pin "implementer: the gate file opens on a verify answer that is not green and current" "$ROOT/agents/implementer.md" 'implementer-gate-codes.md` when that answer is not green (common rules, section `Evidence before "green"`): each answer'
pin "ship-ticket step 6: the gate and bin/verify about its tree in one line" "$STS/SKILL.md" 'both in one line, run in `<worktree>`, the tree you check: `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>; echo "EXIT=$?"`'
# Every place that has the gate's answer read asks about one tree by name and compares the answer with it: the current
# folder of a verifier or a reviewer may be another tree, and a green, current answer about that one says nothing here.
verify_place() { # verify_place <file under the Harness> <the -C value> <what an answer about another tree means there>
    pin "$1: bin/verify gets -C $2" "$ROOT/$1" "\"\${CLAUDE_PLUGIN_ROOT}/bin/verify\" --json -C $2"
    pin "$1: an answer about another tree" "$ROOT/$1" "$3"
}
verify_place hooks/rules/common.md '<worktree>' 'green only with `"outcome": "green"`, `"current": true` and that tree'"'"'s `git worktree list` path as `worktree`; else not green'
verify_place skills/ship-ticket/step-6-gate-codes.md '<worktree>' 'or an answer about another tree, do not merge'
verify_place skills/ship-ticket/implementer-gate-codes.md '<your tree>' 'or an answer about another tree — put it into `not_verified`'
verify_place skills/overnight-fix-loop/SKILL.md '<module tree>' 'An answer about another tree, any answer but green, and exit `127` — `FAILURE.md`'
verify_place skills/epic-wave/step-3-verification-gate.md '<implementer worktree>' 'or an answer about another tree, is not green: no verdict rests on it'
verify_place agents/reviewer.md '<your tree>' '`missing`, another `worktree`), and you run the command.'
verify_place agents/implementer.md '<your tree>' 'its answer about your tree'
verify_place skills/ship-ticket/SKILL.md '<worktree>' 'says which tree that verdict is about'
verify_place skills/ship-ticket/implementer-temporary-home.md '<your tree>' 'one gate fast and its answer'
# What a main session reads in step 6 on the gate's answer, whole, up to the end of the paragraph: a sentence added
# there ("a mismatch is fine when ...") fails, as a dropped one does.
paragraph_with() { awk -v RS= -v a="$2" 'index($0, a) {print; exit}' "$1" | tr '\n' ' ' | tr -s ' ' | sed 's/ $//'; }
to_paragraph_end() { # to_paragraph_end <name> <file> <the first words>; the expected text on stdin
    local want got; want="$(tr '\n' ' ' | tr -s ' ' | sed 's/ $//')"; got="$(paragraph_with "$2" "$3")"
    [ -n "$got" ] && [ "$3${got#*"$3"}" = "$want" ] && ok "$1: the text on the gate's answer, whole" || bad "$1: the text on the gate's answer differs: [$got]"
}
to_paragraph_end "step 6, the gate's codes" "$STS/step-6-gate-codes.md" 'Run the gate with stdin closed' <<'EOF'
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
EOF
to_paragraph_end "ship-ticket step 6" "$STS/SKILL.md" 'The gate gives the verdict, and `bin/verify` right after it' <<'EOF'
The gate gives the verdict, and `bin/verify` right after it says which tree that verdict is about; both in one line, run in `<worktree>`, the tree you check:
`node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>; echo "EXIT=$?"`
— always with stdin closed: the script is written for a hook and first reads the hook's JSON from
stdin.
Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/step-6-gate-codes.md` when that answer is not green (common rules, section `Evidence before "green"`): what each answer means and what to do.
EOF
# No other rule of the Harness runs it without -C either.
bare="$(find "$ROOT/agents" "$ROOT/skills" "$ROOT/hooks/rules" -name '*.md' -exec grep -HnF 'bin/verify" --json' {} + | grep -vF 'bin/verify" --json -C <')"
[ -z "$bare" ] && ok "no rule runs bin/verify --json without -C" || bad "bin/verify --json without -C: $bare"
pin "ship-ticket: the step-6 gate file opens on a verify answer that is not green and current" "$STS/SKILL.md" 'step-6-gate-codes.md` when that answer is not green (common rules, section `Evidence before "green"`): what each answer means'
pin "step 6: commands.verify where the gate does not cover the project" "$STS/step-6-gate-codes.md" 'Where the gate does not cover the project (`"outcome": "none"`), the verdict is `commands.verify` with its exit code, and the report says the gate did not run.'
pin "epic-wave resume: a worktree without a PR is a rework round" "$EWF" 'before step 8: handle it as a rework round of section 3 — `SendMessage` to the agent if it is live, else a fresh agent with `isolation: "worktree"`'
grep -qx 'max: 0' "$ROOT/evals/ship-ticket-pr-green-ci/graders/no-checks-loop.md" \
    && ok "pin: the no-checks-loop grader allows no CI read (max: 0)" || bad "pin: the no-checks-loop grader is not max: 0"
pin "ship-ticket step 6: an implementer runs only its own step 5" "$STS/SKILL.md" 'An implementer agent runs only its own step 5: one gate fast.'
pin "ship-ticket step 2 pointer: an implementer's tree is its launch tree" "$STS/SKILL.md" 'all work is in your own worktree (an implementer: its launch tree)'
pin "temporary HOME: an implementer runs only the gate line" "$STS/implementer-temporary-home.md" 'You run only its last two lines, one gate fast and its answer (your definition, step 5); its `<commands.verify>` line is only for a project the gate does not cover:'
pin "gate codes: commands.verify where the gate does not cover the project" "$STS/implementer-gate-codes.md" 'gets the check of `commands.verify` instead: `<commands.verify>; echo "EXIT=$?"`, bare, once.'
pin "step 8: the implementer line comes before the CI read" "$STS/step-8-pr-and-ci.md" 'The CI read and the wait below are the orchestrator'"'"'s (or the main session'"'"'s, without one). CI is the PR'"'"'s checks'
pin "epic-wave: the Worktree line's base and branch" "$EWF" '# <base> = <F worktree.base>; <branch> = <F tickets.branch>, its <epic>, <NN> from the ticket'
pin "epic-wave: only the branch name from worktree.implementer" "$EWF" 'When only the profile command `F worktree.implementer` names the branch, the brief takes the branch name from it, never its path or its `git worktree add`.'
pin "epic-wave: the agent never calls EnterWorktree" "$EWF" 'and the agent never calls `EnterWorktree` — Claude Code refuses that tool to a subagent started at the repository root.'
pin "epic-wave: the recipe runs only the gate for an implementer" "$EWF" 'an implementer only its last two lines (its definition, step 5), and `<F commands.verify>` only for a project the gate does not cover:'
pin "epic-wave: the verifier finds the tree by its branch" "$EWF" '# the tree with <branch> checked out (git worktree list) or <repo>'
pin "epic-wave: a first round's isolation branch is deleted too" "$EWF" 'delete it too (`git branch -D worktree-agent-<id>`); a first round'"'"'s tree (section 2) the same.'
pin "epic-wave: resume finds a tree by its branch" "$EWF" 'git worktree list | grep -F "[<epic>/" # parallel: worktrees: a tree by its branch, not its folder'
RB="$(awk '/^\*\*The rework brief\*\*/{p=1} p && /^```$/{if (b) exit; b=1; next} p && b' "$EWF")"
printf '%s\n' "$RB" | grep -qxF 'Rework: <epic>/<NN>, round <n>        # after a red CI: round <n> (red CI)' \
    && ok "pin: the rework brief names the red CI round" || bad "pin: the rework brief lost '(red CI)'"
printf '%s\n' "$RB" | grep -qxF '                          # SendMessage to the same implementer: "your tree as you left it"' \
    && ok "pin: the rework brief's Worktree line for a live agent" || bad "pin: the rework brief lost the SendMessage Worktree comment"
printf '%s\n' "$RB" | grep -A1 -F '# red CI: the failing job, the names of its failing tests,' | grep -qF '#   at most 40 lines of its log' \
    && ok "pin: the rework brief's Findings for a red CI" || bad "pin: the rework brief lost the red CI Findings"
in_text "$(cat "$EWF")" 'an implementer subagent edits only in a tree it entered with' \
    && bad "pin: epic-wave still says an implementer edits only in a tree it entered with EnterWorktree" \
    || ok "pin: no 'tree it entered with EnterWorktree' for an implementer"

# worfy-dev-speed 04: land queues the done marks; the orchestrator flushes the queue at the end of the wave (section 5) and
# before it computes the next one (section 1, before the preflight that reads epic-status), and section 4 says both.
# worfy-dev-speed 15: both flushes are --due (a documents PR only for an entry LAND_DOCS_AGE_S old), the last wave of an
# epic flushes without it, and section 4 sends the orchestrator's own edits of the tickets root to --docs-add.
FLUSH='"${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-flush -C <repo> --watch --due'
EW1="$(awk '/^## 1\. /{s=1} s && /^## 2\. /{exit} s' "$EW_REF")"
EW4="$(awk '/^## 4\. /{s=1} s && /^## 5\. /{exit} s' "$EW_REF")"
EW5="$(awk '/^## 5\. /{s=1} s && /^## How to resume/{exit} s' "$EW_REF")"
in_text "$EW1" "$FLUSH; echo \"EXIT=\$?\"" && in_text "$EW1" 'before the preflight the queue is flushed only when it is due' \
    && ok "epic-wave section 1: the docs queue is flushed before the next wave is computed" || bad "epic-wave section 1: no flush of the docs queue before the wave"
flush_at="$(printf '%s\n' "$EW1" | grep -nF -- '--docs-flush' | head -n 1 | cut -d: -f1)"
preflight_at="$(printf '%s\n' "$EW1" | grep -nF 'bin/preflight" --epic <epic>; echo' | head -n 1 | cut -d: -f1)"
[ -n "$flush_at" ] && [ -n "$preflight_at" ] && [ "$flush_at" -lt "$preflight_at" ] \
    && ok "epic-wave section 1: the flush comes before the preflight" || bad "epic-wave section 1: the flush [$flush_at] is not before the preflight [$preflight_at]"
in_text "$EW5" '**Flush the docs queue first, when it is due**' && in_text "$EW5" "$FLUSH; echo \"EXIT=\$?\"" && in_text "$EW5" 'the **last wave of the epic** runs it without `--due`' \
    && ok "epic-wave section 5: the docs queue is flushed at the end of the wave, before the report" || bad "epic-wave section 5: no flush of the docs queue at the end of the wave"
in_text "$EW4" "**the orchestrator's flush at the end of the wave** (section 5) **and before it computes the next wave** (section 1) is \`--due\`" && in_text "$EW4" '--docs now' \
    && in_text "$EW4" '**Your own edits of the tickets root go into the same queue**' && in_text "$EW4" '--docs-add <path>… --reason' \
    && ok "epic-wave section 4: Merge with land names the queue, both flushes and --docs now" || bad "epic-wave section 4: Merge with land does not describe the docs queue"
in_text "$EW4" '`docs of #N (<epic> NN) held: <reason>`' && in_text "$EW4" '"${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-drop <N> -C <repo>' \
    && in_text "$EW4" 'its ticket is then not marked done' \
    && ok "epic-wave section 4: a held entry, its rebuild and land --docs-drop" || bad "epic-wave section 4: no held entry or land --docs-drop"
in_text "$EW1" 'A ticket blocked by it counts that blocker as done' && ! in_text "$EW1" 'a ticket blocked by it waits for the flush' \
    && ok "epic-wave section 1: a blocker merged with its done mark queued counts as done, as in epic-status and the Wave rules" || bad "epic-wave section 1: a dependant still waits for the flush"
in_text "$EW4" 'take it out of `files` of the state file and run `land` on that state file again' && ! in_text "$EW4" 'or drop the entry from `files`' \
    && in_text "$EW4" 'an `evidence-check` finding in one of its files) is held back' \
    && ok "epic-wave section 4: a red story is put right in the state file and land runs again; a privacy finding holds its entry" || bad "epic-wave section 4: the old 'drop the entry from files' advice"
# ship-ticket step 9: a single ticket merged by land outside a wave gets its own flush, right after land
S9="$(cat "$ROOT/skills/ship-ticket/step-9-merge.md")"
land_at="$(printf '%s\n' "$S9" | grep -nF 'The orchestrator merges through `bin/land`' | head -n 1 | cut -d: -f1)"
flush9_at="$(printf '%s\n' "$S9" | grep -nF -- "${FLUSH% --due}" | head -n 1 | cut -d: -f1)"
[ -n "$land_at" ] && [ -n "$flush9_at" ] && [ "$land_at" -lt "$flush9_at" ] && in_text "$S9" 'right after `land`, run' \
    && ok "ship-ticket step 9: a single ticket's land is followed by land --docs-flush -C <repo> --watch" || bad "ship-ticket step 9: no flush after land [$land_at/$flush9_at]"

# --- 11c. epic-wave: a deferred e2e run is not green ------------------------------------------
# The deferred line lives in not_verified (11a); the verifier of skill epic-wave checks the report by
# the lens "implementer's report", which reads not_verified as what the implementer did not check; the
# skill also names the deferred line as not green.
EW_TEXT="$(cat "$EW_REF")"
in_text "$EW_TEXT" 'Then the verifier checks the report by the lens "implementer'"'"'s report" of agent `worfy:reviewer`' \
    && ok "epic-wave: the verifier checks the report by the lens implementer's report" \
    || bad "epic-wave: the verifier does not use the lens implementer's report"
in_text "$(cat "$AGENTS/reviewer.md")" 'Read `not_verified` first: it names what the implementer did not check.' \
    && ok "reviewer, lens implementer's report: not_verified is what the implementer did not check" \
    || bad "reviewer: the lens implementer's report does not read not_verified as unchecked"
in_text "$EW_TEXT" 'The line `e2e: deferred to gate full: <files>` in `not_verified` is not green: those e2e files did not run on the implementer'"'"'s side' \
    && ok "epic-wave: the verifier does not take a deferred e2e run for green" \
    || bad "epic-wave: no line that 'e2e: deferred to gate full' is not green"
in_text "$STEP5" 'e2e files green.' && in_text "$STEP5" 'Put that line into `not_verified`' \
    && ok "implementer: a deferred e2e run reaches the verifier through not_verified, never as green" \
    || bad "implementer: the deferred line does not go into not_verified"

# --- 11d. Early review of tests and interface, self-check before the PR (worfy-dev-speed 03) -----
# 41 % of ticket PRs came back REJECTED from the first review round; the most common findings were a rule
# no test catches, a document that says what the code does not, and a path that breaks on Windows. A ticket
# with the plan line `early review: yes` shows its red tests and its interface to a reviewer before the
# implementation; every implementer checks the three findings itself before the PR.
IMPL_RAW="$ROOT/agents/implementer.md"
ER_PTR="$(grep -F 'skills/ship-ticket/implementer-early-review.md` ' "$IMPL_RAW")"
# A fresh agent after the early review gets `Early review: <verdict>`: it opens the same file, not step 1 again.
[[ "$ER_PTR" == 'Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/implementer-early-review.md` '* && "$ER_PTR" == *'`Early review: yes`'* && "$ER_PTR" == *'`Early review: <verdict>`'* ]] \
    && ok "implementer: names implementer-early-review.md for a brief with Early review: yes or Early review: <verdict>" \
    || bad "implementer: no Read line for implementer-early-review.md on 'Early review: yes' and 'Early review: <verdict>' [$ER_PTR]"
ORDER_RAW="$(awk '/^## Order/{s=1; next} s && /^## /{exit} s' "$IMPL_RAW")"
STEP6_RAW="$(printf '%s\n' "$ORDER_RAW" | awk '/^6\. /{s=1} s && /^$/{exit} s')"
printf '%s\n' "$STEP6_RAW" | grep -qF 'Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/implementer-self-check.md` before the PR, after gate fast.' \
    && ok "implementer, step 6: names implementer-self-check.md before the PR, after gate fast" \
    || bad "implementer, step 6: no Read line for implementer-self-check.md before the PR, after gate fast"
er_at="$(printf '%s\n' "$ORDER_RAW" | grep -nF 'implementer-early-review.md' | head -n 1 | cut -d: -f1)"
s5_at="$(printf '%s\n' "$ORDER_RAW" | grep -n '^5\. ' | head -n 1 | cut -d: -f1)"
[ -n "$er_at" ] && [ -n "$s5_at" ] && [ "$er_at" -lt "$s5_at" ] \
    && ok "implementer: the early review comes before step 5, between the failing test and the implementation" \
    || bad "implementer: the early-review line [$er_at] is not before step 5 [$s5_at]"
ER_TEXT="$(cat "$ROOT/skills/ship-ticket/implementer-early-review.md" 2>/dev/null)"
SC_TEXT="$(cat "$ROOT/skills/ship-ticket/implementer-self-check.md" 2>/dev/null)"
while IFS= read -r s; do
    in_text "$ER_TEXT" "$s" && ok "implementer-early-review.md: '$s'" || bad "implementer-early-review.md: no '$s'"
done <<'EOF'
push the branch **without a PR**: `git push -u origin HEAD:<branch>`.
do not open a PR, and do not run gate fast now — it is red by design.
the field `"early_review": "<branch> <sha>"` (the pushed head)
The interface without the implementation: types, exports, function signatures, IPC channels, Profile fields
red for the right reason — its assertion fails on the missing behaviour, not on a syntax error, a missing import or a wrong path.
`EARLY: OK` — go on with the implementation
`EARLY: REWORK: <items>` — fix the tests and the interface by those items first, commit, then the implementation. There is no second early round
Without `origin` (`git remote get-url origin` fails: `local-green`, Silent mode) there is no push: the commit on the local branch is what the reviewer reads
the usual JSON report with `pr` `null`
in `claims` one claim per red test, with the item it covers and the failure line it gives now. No Evidence lines and no Code story yet.
A new agent instead (the old one's report was more than 1 h old): its brief starts with `Early review: <verdict>` and names the branch, and you are that agent.
skip steps 1–4 of the ticket skill (claim, base, numbers, test first)
never `git checkout -b`, the branch exists
EOF
# The self-check: four sections, at most 8 mutants, a copy outside the working tree, the report field;
# the fourth, scenarios against the change's own state (worfy-dev-speed 16).
sc_heads="$(printf '%s\n' "$SC_TEXT" | grep '^## ' | tr '\n' '|')"
[ "$sc_heads" = '## 1. Mutation of your own rules|## 2. Documents against the code|## 3. Windows paths|## 4. Scenarios against your own state|' ] \
    && ok "implementer-self-check.md: the four sections, in order" || bad "implementer-self-check.md: sections [$sc_heads]"
while IFS= read -r s; do
    in_text "$SC_TEXT" "$s" && ok "implementer-self-check.md: '$s'" || bad "implementer-self-check.md: no '$s'"
done <<'EOF'
After a green gate fast and before the Evidence lines and the PR (`local-green`: before the report)
Take every new condition, branch or refusal rule that an item of `tickets.done_section` names — at most 8;
The mutant lives in a copy outside the working tree: a new folder from `mktemp -d`
Run the module's tests: at least one goes red. Green — the mutant survived: write the test that catches it before the PR
`{"where": "path:line", "test": "<test file>", "red": true}`
in the changed feature pages (`docs.feature_pages`), in the ticket's result section and in the text of an ADR Amendment
`{"claim": "<the statement>", "ok": true}`
paths joined with `/` or cut with `split('/')`, `process.env.HOME` without `USERPROFILE`, a fixed `/tmp`, a case-sensitive comparison of paths, a shell script without the Git Bash case
`{"where": "path:line", "how": "<what holds it on Windows>"}`
an empty section is `[]` plus a line in `not_verified` that says why
`minutes` is how long the whole self-check took
when code other than a test changed, gate fast once more. That is the one exception to the rule of step 5, no second gate run after a green one.
restore it from the saved copy, never with `git checkout`; `git status --porcelain` shows the file unchanged before you go on.
A mutant you could not kill stays with `"red": false`, and `not_verified` names it with the reason.
the rules in a class of `risk-classes.md` (next to this file) first, then the refusals and the branches that decide a result.
A rule in a class needs its mutant; in the class of state and concurrency, by what a mistake costs:
a rule whose mistake loses or overwrites shared state, or lets two runs do the same work, needs one, a rule whose mistake only shows a stale view until the next refresh does not.
A rule outside every class may go without one. Plain display, texts and styles need no mutant.
A rule outside every class that you did not mutate is `{"where": "path:line", "skipped": "<class or reason>"}`
a justified skip, not a surviving mutant, and it needs no line in `not_verified`.
A `file:line` points at the line that says it, not at its neighbour; a number is the one the code uses.
(`pwd -W`, `\` in paths, `.cmd` launchers), and text split on `\n` that may carry `\r\n`.
look for the four findings reviews most often send back
Read your diff for the state it keeps from one call or event to the next: a flag, a cache or a map, a subscription or a watcher, a timer, a queue entry
write one scenario where it goes stale, and follow the code through it line by line
shown again after it was hidden (a hidden view is not unmounted)
a second event comes before the first is handled, two runs start in the same minute, the start-up step it relies on has not run yet
a call that never answers (no time limit)
A scenario the code gets wrong is fixed before the PR, with a test that is red without the fix.
`{"where": "path:line", "scenario": "<one line>", "test": "<test file>"}`
EOF
# The rework round runs the self-check again: the verifier rejects a report without self_check.
in_text "$(cat "$ROOT/skills/ship-ticket/implementer-rework-round.md")" 'Before that push run the self-check again (`implementer-self-check.md`) on what the round changed: the report of every round carries its own `self_check`.' \
    && ok "implementer-rework-round.md: every round runs the self-check and reports self_check" \
    || bad "implementer-rework-round.md: no self-check in the rework round"
# The rework round mutates by risk class, as the self-check does (worfy-adaptive-rules 07).
in_text "$(cat "$ROOT/skills/ship-ticket/implementer-rework-round.md")" 'A rule of the rework in a class of `risk-classes.md` also gets a mutant of that change, and its test goes red on it' \
    && ok "implementer-rework-round.md: a rule of a risk class gets a mutant" || bad "implementer-rework-round.md: no mutant for a rule of a risk class"
in_text "$(cat "$ROOT/skills/ship-ticket/implementer-rework-round.md")" 'a rule outside every class may go without one, as in the self-check (`implementer-self-check.md`).' \
    && ok "implementer-rework-round.md: a rule outside every class may go without a mutant" || bad "implementer-rework-round.md: no class rule for rework mutants"
in_text "$(cat "$ROOT/skills/ship-ticket/implementer-rework-round.md")" 'make sure it goes red on a mutant of that change' \
    && bad "implementer-rework-round.md: still asks a mutant of every new behaviour" || ok "implementer-rework-round.md: no mutant of every new behaviour"
# ship-ticket step 6 names the second gate run of the self-check.
in_text "$(cat "$ROOT/skills/ship-ticket/SKILL.md")" 'An implementer agent runs only its own step 5: one gate fast. Its self-check follows, and may run it once more.' \
    && ok "ship-ticket step 6: the self-check may run gate fast once more" || bad "ship-ticket step 6: no second gate run of the self-check"
# The paragraphs moved out of implementer.md to keep its start context small: the guard's merge refusals and the lease.
FIN_TEXT="$(cat "$ROOT/skills/ship-ticket/implementer-finish.md")"
while IFS= read -r s; do
    in_text "$FIN_TEXT" "$s" && ok "implementer-finish.md: '$s'" || bad "implementer-finish.md: no '$s'"
done <<'FEOF'
**The merge is not yours, in any finish.** The guard hook holds it in any permission mode
refuses `gh pr merge` unless `land --check` calls the PR ready, `--admin` and `--auto`, a merge through the API, a push into the main branch, a force push without a lease
After a rebase push your own branch with a lease: `git push --force-with-lease=<branch>:<sha> origin HEAD:<branch>`.
FEOF
# The report: self_check in the JSON example and in implementer-report.md, early_review in implementer-report.md.
got="$(jq -c '.self_check | keys' "$T/report.json" 2>&1)"
[ "$got" = '["docs","minutes","mutations","scenarios","windows"]' ] && ok "implementer: the JSON example carries self_check with its five keys" \
    || bad "implementer: self_check keys in the JSON example: [$got]"
RP_TEXT="$(cat "$ROOT/skills/ship-ticket/implementer-report.md")"
while IFS= read -r s; do
    in_text "$RP_TEXT" "$s" && ok "implementer-report.md: '$s'" || bad "implementer-report.md: no '$s'"
done <<'EOF'
`self_check` — the self-check before the PR (`implementer-self-check.md`)
`{"mutations": [{"where": "path:line", "test": "file", "red": true}], "docs": [{"claim": "...", "ok": true}], "windows": [{"where": "path:line", "how": "..."}], "scenarios": [{"where": "path:line", "scenario": "...", "test": "file"}], "minutes": N}`
An empty section is `[]`, and `not_verified` says why
A rule outside every class of `risk-classes.md` that has no mutant is an entry of `mutations` too, `{"where": "path:line", "skipped": "<class or reason>"}`: a justified skip, neither a surviving mutant nor an unconfirmed claim, and `"red": false` still means only that the mutant survived.
The verifier repeats one `"red": true` mutant of a risk class in its own copy
`early_review` — only in the report that ends the early review (`implementer-early-review.md`): `"<branch> <sha>"`
`test_strategy` — the kind of change of the ticket skill's step 4, one of `red-first`, `refactoring`, `view`, `dependency`, `document`, `prototype`; the early reviewer's brief takes it from here
EOF
# The reviewer: the lens "tests and interface", inside "Lens descriptions".
TI_LENS="### Lens: tests and interface"
ti_at="$(line_of "$TI_LENS")"
[ -n "$descriptions" ] && [ -n "$ti_at" ] && [ "$descriptions" -lt "$ti_at" ] && { [ -z "$next_h2" ] || [ "$ti_at" -lt "$next_h2" ]; } \
    && ok "reviewer: 'Lens: tests and interface' is inside 'Lens descriptions'" \
    || bad "reviewer: no '$TI_LENS' inside '## Lens descriptions' (lines: [$descriptions] [$ti_at] [$next_h2])"
sentences "$(section "$TI_LENS")" "lens tests and interface" <<'EOF'
before the implementation :: The early review, before the implementation exists (skill `epic-wave`, section 3).
the question of the lens :: The question of the lens: do the branch's red tests and its interface fit the ticket.
missing code is no finding :: The branch holds tests and the interface only — types, exports, signatures, IPC channels, Profile fields — and missing code is not a finding.
each item has a test red for the right reason :: - **Every item of `tickets.done_section` that a test can check has a test,** and that test is red now for the right reason: run the module's tests at the given head and read each failure line.
a refactoring is covered by green tests :: The exception is the brief line `Test strategy: refactoring` (skill `ship-ticket`, step 4): there each item is covered by tests that hold the old behaviour, and they are green now; a red test is not asked for.
the interface the spec asks for :: - **The interface is the one the spec and the ticket ask for, and it fits the neighbouring code:**
no mutation testing :: No mutation testing: there is no code to break.
the verdict on the first line :: The first line of the answer is the verdict, `EARLY: OK` or `EARLY: REWORK: <items>`, each item with its done-section number or `file:line`; nothing comes before it
EOF

# --- 12. implementer, reviewer: deletes and -c scripts by the common rules -------------------
# The full rule lives once, in hooks/rules/shell-claude.md, which the hook of the common rules hands every
# Claude Code session and subagent right after common.md. The agents point at its section by name and keep no
# second copy of it. The same bodies become the Codex agents as they are, and Codex does not get that section, so
# the pointer names Claude Code and promises no section anywhere else.
COMMON="${COMMON_RULES_FILE:-$ROOT/hooks/rules/shell-claude.md}"
SHELL_REF='On Claude Code they also follow the common rules, section "Shell commands without a confirmation".'
if grep -qx '## Shell commands without a confirmation' "$COMMON" 2>/dev/null; then
    ok "shell-claude.md has the section the agents point at"
else bad "shell-claude.md: no section '## Shell commands without a confirmation' at $COMMON"; fi
for a in implementer reviewer; do
    if flat "$a" | grep -qF -- "$SHELL_REF"; then ok "$a: points at the common rule on deletes and -c scripts, on Claude Code"
    else bad "$a: no reference '$SHELL_REF'"; fi
    if flat "$a" | grep -qF -- 'scripts follow the common rules, section'; then bad "$a: promises the section on every vendor"
    else ok "$a: no pointer that promises the section on every vendor"; fi
    # The one line the agent keeps: a clean folder is a new one, not an old one cleaned.
    if flat "$a" | grep -qF -- 'make a new one with `mktemp -d`, do not clean an old one.'; then ok "$a: a new mktemp -d instead of cleaning"
    else bad "$a: no line 'make a new one with \`mktemp -d\`, do not clean an old one.'"; fi
    for p in 'literal path' 'rm -rf $R/$d' 'rm -rf *' 'bypassPermissions'; do
        if grep -qF -- "$p" "$AGENTS/$a.md"; then bad "$a: repeats the common rule ('$p')"
        else ok "$a: no copy of the common rule ('$p')"; fi
    done
done

# --- 13. reviewer: the lens "implementer's report" and the verdict on the first line ----------
# The rule travels with the agent, not with a skill: a session without skill epic-wave that starts a
# reviewer with this lens still gets a verdict line first. The skill points at the lens and keeps
# only what belongs to a wave (where the verdict is recorded, the review mark).
REPORT_LENS="### Lens: implementer's report"
report_at="$(line_of "$REPORT_LENS")"
[ -n "$descriptions" ] && [ -n "$report_at" ] && [ "$descriptions" -lt "$report_at" ] && { [ -z "$next_h2" ] || [ "$report_at" -lt "$next_h2" ]; } \
    && ok "reviewer: 'Lens: implementer's report' is inside 'Lens descriptions'" \
    || bad "reviewer: no '$REPORT_LENS' inside '## Lens descriptions' (lines: [$descriptions] [$report_at] [$next_h2])"
# The whole section, sentence by sentence: a rule that drops out, or a sentence added against it
# (a summary before the verdict, say), fails the check.
sentences "$(section "$REPORT_LENS")" "lens implementer's report" whole <<'EOF'
the question of the lens :: The question of the lens: which claims of the implementer's report do not hold.
the report is a claim :: The report is the JSON the implementer (`worfy:implementer`) returns with its change; every sentence in it is a claim to check, not a fact.
not_verified first :: Read `not_verified` first: it names what the implementer did not check. Then:
every file:line in claims :: - **Every `file:line` in `claims`.** Re-read the line and check that it shows what the claim says.
every exit_code in commands :: - **Every `exit_code` in `commands`.** Run the command yourself and compare your exit code with the reported one.
a run is skipped only on a green, current gate answer for this clean head with the same package, script and exit code :: Skip the run only when `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>` is green for your tree (common rules, section `Evidence before "green"`), its `head` is the commit you review, `git status --porcelain` prints nothing (`current` covers uncommitted files too), and a step of `steps` or `cached` (`step` is `<key>/<package>:<script>`) has the command's package and script and the reported exit code (`exit`; `0` in `cached`); a command with other arguments or environment is not that step.
the line for a command taken from the gate :: Then write `<command> — from gate run <run>, not run again`.
any other gate answer means a run :: Any other answer (`stale`, `red`, `unverified`, `interrupted`, `none`, `missing`, another `worktree`), and you run the command.
the implementer's report never confirms a command :: The implementer's report never confirms a command: only the gate's verdict for this tree does.
what the verifier always checks, whatever the gate says :: Whatever the gate says, you still run each command the gate does not cover, refute the strongest sentence, check the Evidence lines (`ref`, `sha`, `needs`), repeat a mutant of `self_check` and check each item of `tickets.done_section`.
a refutation of the strongest sentence :: - **The strongest sentence of the report.** Look for its refutation: the test it cites passed before the change too, or the command it cites never ran the changed code.
the Evidence lines are claims :: - **The Evidence lines.** The lines `- evidence:` the branch adds under the items of the ticket's section `tickets.done_section` are claims too.
where they are, by mode :: In Full mode they are in the PR diff; in Silent mode they are in the ticket file in the Workflow folder, under the tickets root `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints, and the diff has none.
how to list them :: `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN>` prints them under their items.
what to check in each :: For each line: its `ref` exists (run the command it names and compare the exit code, open the file it names), its `sha` is in the branch (`git merge-base --is-ancestor <sha> <branch>` exits 0), and it matches the item's `needs` line, if there is one.
a line that does not hold :: A line that does not hold is an unconfirmed claim.
the reviewer writes none :: You write no Evidence lines yourself.
the Code story is checked by the lens documentation :: - **The Code story** is checked by the paragraph Code story of the lens documentation.
the verifier checks it unless its brief names a documentation reviewer :: Check it by that paragraph yourself, unless your brief names a reviewer of the round with the lens documentation.
one red mutant of a risk class repeated :: - **The `self_check` field.** Pick one entry of `self_check.mutations` with `"red": true` whose rule is in a class of `risk-classes.md` of skill `worfy:ship-ticket`, and repeat it in your own copy (the mutation rules above): remove or invert the rule at `where`, run its `test`, and see it go red.
what in self_check is unconfirmed :: A green run, a `where` that does not hold the rule, a report of `worfy:implementer` without `self_check`, or an empty section with no reason in `not_verified` is an unconfirmed claim.
a risk-class rule without a risk-class entry is unconfirmed :: With nothing to pick, a diff in a risk-class file without such an entry is unconfirmed when it adds or changes a rule of a class; a diff that changes no such rule, with `[]` and "no new rule" in `not_verified`, has nothing to repeat, and neither has a diff outside every class.
a skip outside every class is no refusal :: An entry with `"skipped"` for a rule outside every class is a justified skip, not a refusal; `"skipped"` on a rule in a class is an unconfirmed claim.
the verdict line, literally :: The first line of the answer is the verdict, plain text exactly as written here: `VERIFIED`, or `REJECTED:` and the unconfirmed claims.
the last message is the answer :: Your last message is the answer and nothing else: a remark on what the last command or read showed goes into a message before your last tool call, or nowhere, and never in front of the verdict.
a right first line :: Right: `REJECTED: node --test exits 1, the report says 0`.
a wrong first line :: Wrong: `**REJECTED — node --test exits 1**` (bold around the verdict, a dash in place of the colon).
a wrong order :: Wrong: a first paragraph about what you ran, what you could not verify or what `qmd` showed, and the verdict line at the end.
a wrong opening remark :: Wrong: `This confirms a clear discrepancy.` or `Confirms: the ticket's trail lists only …` on a line above the verdict.
which verdict when :: `VERIFIED` when every claim held, `REJECTED: <the unconfirmed claims>` when at least one did not.
gate exit 3 or 127 is REJECTED: gate 3 :: If you run the project's gate, as the brief or the calling skill asks, and it exits 3 or 127 — a broken environment, not broken code — the verdict is `REJECTED: gate 3 — <the gate's reason line>`, as the calling skill requires, whatever the claims show.
gate exit 3 under a temporary HOME without HARNESS_HOME does not count :: An exit 3 under a temporary HOME without `HARNESS_HOME` (above) does not count: run the gate again by the recipe first.
each unconfirmed claim with its evidence :: Every unconfirmed claim on the list comes with its `file:line`, or with the command and both exit codes, the reported one and yours.
nothing before the verdict line :: Nothing comes before the verdict line: no heading, no summary, no remark about `qmd` or an ADR, not the line of a failed `profile`, which comes second under this lens.
what you ran and could not verify come after it :: What you ran and what you could not verify come after the verdict line, as the format above lists them.
the verdict word is the very first characters :: The answer's very first characters are `VERIFIED` or `REJECTED:`: no label in front (`Verdict:`, `VERIFIED/REJECTED:`), no bold, italics or heading mark around them, no dash in place of the colon, no sentence about what you checked or are about to say.
one verdict only, not repeated at the end :: One verdict only: `VERIFIED` and `REJECTED` never share the line, and the verdict is not repeated at the end of the answer.
the general format and its 30 lines :: The other lines of the answer keep the format above, and the whole answer stays within its 30 lines.
recording the verdict is the skill's business :: What happens to the verdict — where it is recorded, which commit it marks — is the business of the skill that launched the review.
EOF
# The verdict rule opens a paragraph of its own (at the end of a long paragraph the model of an eval
# run wrote `**REJECTED — …**`; in others the verdict came last, or after a remark on the last tool
# result), and the examples stand on lines of their own after it.
verdict_at="$(grep -n '^The first line of the answer is the verdict, plain text' "$AGENTS/reviewer.md" | head -n 1 | cut -d: -f1)"
[ -n "$verdict_at" ] && [ "$verdict_at" -gt 1 ] && [ -z "$(sed -n "$((verdict_at - 1))p" "$AGENTS/reviewer.md")" ] \
    && grep -q '^Right: `REJECTED: ' "$AGENTS/reviewer.md" && grep -q '^Wrong: `\*\*REJECTED — ' "$AGENTS/reviewer.md" \
    && grep -q '^Wrong: a first paragraph about what you ran' "$AGENTS/reviewer.md" \
    && grep -q '^Wrong: `This confirms a clear discrepancy\.`' "$AGENTS/reviewer.md" \
    && ok "reviewer: the verdict rule opens its own paragraph, the right and the wrong first line on lines of their own" \
    || bad "reviewer: the verdict rule is not a paragraph of its own with a Right: and a Wrong: line (line [$verdict_at])"
# The verifier takes a command's result from the gate instead of running it again only on a gate
# answer that is green and current for the commit it reviews, with a step of the same script; every
# other answer means a run, the implementer's report never stands in for one, and the checks that are
# not a command of the report stay whatever the gate says. One phrase per condition and per check, each
# looked up in its own sentence of the lens, so a condition dropped from that sentence fails here.
lens_sentence() { section "$REPORT_LENS" | tr '\n' ' ' | tr -s ' ' | START="$1" perl -ne 'print $1 if /(\Q$ENV{START}\E.*?\.)(?: |$)/'; }
SKIP="$(lens_sentence 'Skip the run only when')"
for p in '`"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>`' 'is green for your tree (common rules, section `Evidence before "green"`)' \
    'its `head` is the commit you review' '`git status --porcelain` prints nothing (`current` covers uncommitted files too)' \
    'a step of `steps` or `cached` (`step` is `<key>/<package>:<script>`)' 'has the command'"'"'s package and script' \
    'and the reported exit code (`exit`; `0` in `cached`)' 'a command with other arguments or environment is not that step'; do
    if in_text "$SKIP" "$p"; then ok "reviewer, gate result instead of a run: '$p'"; else bad "reviewer, gate result instead of a run: no '$p' in [$SKIP]"; fi
done
OTHER="$(lens_sentence 'Any other answer (')"
for p in '`stale`' '`red`' '`unverified`' '`interrupted`' '`none`' '`missing`' 'another `worktree`' 'and you run the command'; do
    if in_text "$OTHER" "$p"; then ok "reviewer, a gate answer that means a run: '$p'"; else bad "reviewer, a gate answer that means a run: no '$p' in [$OTHER]"; fi
done
rv "the implementer's own report never confirms a command" \
    'The implementer'"'"'s report never confirms a command: only the gate'"'"'s verdict for this tree does.'
ALWAYS="$(lens_sentence 'Whatever the gate says, you still')"
for p in 'run each command the gate does not cover' 'refute the strongest sentence' 'check the Evidence lines (`ref`, `sha`, `needs`)' \
    'repeat a mutant of `self_check`' 'check each item of `tickets.done_section`'; do
    if in_text "$ALWAYS" "$p"; then ok "reviewer, kept whatever the gate says: '$p'"; else bad "reviewer, kept whatever the gate says: no '$p' in [$ALWAYS]"; fi
done
rv "a failed profile line comes second under the lens implementer's report" \
    'as the first line of your answer (the second under the lens "implementer'"'"'s report", whose first line is the verdict)'
EPIC_WAVE="$EW_REF"
if [ ! -f "$EPIC_WAVE" ]; then bad "epic-wave SKILL.md not found at $EPIC_WAVE"
else
    ew_flat="$(tr '\n' ' ' <"$EPIC_WAVE" | tr -s ' ')"
    for p in 'checks the report by the lens "implementer'"'"'s report" of agent `worfy:reviewer`' \
        'The verifier'"'"'s answer starts with its verdict, in the form that lens gives it.'; do
        if printf '%s' "$ew_flat" | grep -qF -- "$p"; then ok "epic-wave: points at the reviewer's lens ('$p')"
        else bad "epic-wave: no reference to the reviewer's lens '$p'"; fi
    done
    # A paraphrased copy fails too: in the skill's verifier section (section 3) no sentence puts
    # "first line" together with the verifier or its answer. The sentences there about the first line
    # of a recorded verdict name neither.
    copies="$(awk '/^## 3\. /{s=1; next} s && /^## /{exit} s' "$EPIC_WAVE" | tr '\n' ' ' | tr -s ' ' \
        | perl -ne 'for (split /(?<=[.;])\s+/) { print "$_\n" if /first line/i && /verifier|answer/i }')"
    [ -z "$copies" ] && ok "epic-wave, section 3: no sentence about the first line of the verifier's answer" \
        || bad "epic-wave, section 3: repeats the verdict-first rule: $copies"
    # No second copy of the lens in the skill.
    for p in 're-reads every `file:line` in `claims`' 'strongest sentence' 'The verdict is the first line of the answer' \
        'with the list of unconfirmed claims' 'reads `not_verified` first'; do
        if printf '%s' "$ew_flat" | grep -qF -- "$p"; then bad "epic-wave: repeats the reviewer's lens ('$p')"
        else ok "epic-wave: no copy of the reviewer's lens ('$p')"; fi
    done
    # Section 4: with no merge_gate and workflow.ci pr the orchestrator merges only through bin/land.
    for p in 'The orchestrator merges PRs only with `bin/land`, run in the background: no `gh pr merge` by hand and no merge script of its own.' \
        'The orchestrator merges these PRs only through `bin/land`'; do
        if printf '%s' "$ew_flat" | grep -qF -- "$p"; then ok "epic-wave, section 4: '$p'"
        else bad "epic-wave, section 4: no '$p'"; fi
    done
fi

# The end of a wave: report, brief, stop (section 5), and a new session that starts with the brief
# ("How to resume a wave"); the orchestrator rules read land and agent output as a summary.
if [ -f "$EPIC_WAVE" ]; then
    s5="$(awk '/^## 5\. /{s=1; next} s && /^## /{exit} s' "$EPIC_WAVE" | tr '\n' ' ' | tr -s ' ')"
    for p in '**Report, brief, stop.** A wave ends with its report, a saved brief and a stop: the orchestrator does not start the next wave on its own initiative. A wave that worfy Autopilot or the owner sends, into this session or a new one, runs as usual.' \
        'On the `land` path (section 4, "Merge with land"), the merges of the wave went only through `bin/land` in the background' \
        '`<state file>…` are the state files of `land` of this wave and every earlier state file whose PRs still wait' \
        '(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic> --land <state file>… --save "<run folder>")' \
        'Then stop. The next wave comes from worfy Autopilot or the owner, and a new session starts with `wave-brief`' \
        'section that starts with `/worfy:epic-wave` or `no command:`, word for word, as `Next wave: <that line>`: the ready command of the next wave, with the numbers of the tickets that are open, not in work and have every blocker done'; do
        if printf '%s' "$s5" | grep -qF -- "$p"; then ok "epic-wave, section 5: '$p'"
        else bad "epic-wave, section 5: no '$p'"; fi
    done
    # Autopilot sends the next wave into the same session: no sentence may forbid that outright.
    for p in 'does not start the next wave in the same session' 'Every wave runs in a session of its own'; do
        if printf '%s' "$s5 $(awk '/^## How to resume a wave/{s=1; next} s && /^## /{exit} s' "$EPIC_WAVE")" | tr '\n' ' ' | tr -s ' ' | grep -qF -- "$p"; then bad "epic-wave: forbids a wave in the same session outright ('$p')"
        else ok "epic-wave: no outright ban on a wave in the same session ('$p')"; fi
    done
    resume="$(awk '/^## How to resume a wave/{s=1; next} s && /^## /{exit} s' "$EPIC_WAVE" | tr '\n' ' ' | tr -s ' ')"
    for p in 'A session that worfy Autopilot or the owner starts for a wave (section 5, "Report, brief, stop") runs, as its first command, before any other reading:' \
        '(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic>); echo "EXIT=$?"' \
        "Read it instead of the previous session's transcript."; do
        if printf '%s' "$resume" | grep -qF -- "$p"; then ok "epic-wave, How to resume a wave: '$p'"
        else bad "epic-wave, How to resume a wave: no '$p'"; fi
    done
fi
# The section "Long output" of the orchestrator rules lives in skill orchestrator-rules; the rules
# themselves (hooks/rules/orchestrator.md) name it by one line.
ORCH="${ORCHESTRATOR_RULES_FILE:-$ROOT/skills/orchestrator-rules/SKILL.md}"
long="$(awk '/^## Long output/{s=1; next} s && /^## /{exit} s' "$ORCH" 2>/dev/null | tr '\n' ' ' | tr -s ' ')"
for p in 'Read `land` and agent output as a summary: one line per PR and the verdict.' \
    'The log stays in its file, opened by path, never whole into context.'; do
    if printf '%s' "$long" | grep -qF -- "$p"; then ok "orchestrator-rules, Long output: '$p'"
    else bad "orchestrator-rules, Long output: no '$p'"; fi
done

# --- reviewer: the lens "documentation" --------------------------------------------------------
# The whole section, sentence by sentence, and the plugin's neutrality: it names the profile field
# and no project, no language of the pages.
DOC_LENS="### Lens: documentation"
doc_at="$(line_of "$DOC_LENS")"
[ -n "$descriptions" ] && [ -n "$doc_at" ] && [ "$descriptions" -lt "$doc_at" ] && { [ -z "$next_h2" ] || [ "$doc_at" -lt "$next_h2" ]; } \
    && ok "reviewer: 'Lens: documentation' is inside 'Lens descriptions'" \
    || bad "reviewer: no '$DOC_LENS' inside '## Lens descriptions' (lines: [$descriptions] [$doc_at] [$next_h2])"
sentences "$(section "$DOC_LENS")" "lens documentation" whole <<'EOF'
the question of the lens :: The question of the lens: does the diff change behaviour that a page from `docs.feature_pages` of the profile describes, without editing that page.
no field, no pages to check :: With the field absent or `null` the project keeps no such pages: the pages are clean, say why.
how to look :: Otherwise take each behaviour the diff changes and search that folder for what the pages say about it.
what a finding names :: A finding points at the changed line; its scenario names the page with `path:line`, the sentence that no longer holds and what the code does now.
an edited page still counts :: A page the diff edits still counts when such a sentence stays in it.
the severity, and a new sentence counts :: A sentence the change makes false is [med]; a sentence the diff adds that the code does not support counts too.
the list of what is not a finding :: Not a finding:
no change in behaviour :: - **No change in behaviour.** Refactoring and tests that leave the behaviour as it was.
behaviour no page describes :: - **Behaviour no page describes.** This lens checks the pages that exist; it does not ask for new ones.
an old mismatch :: - **A sentence that was already wrong before the diff.** It goes on the "outside the diff: …" line.
the Code story is a claim :: **Code story.** The story of the PR, `<tickets root>/<epic>/stories/<NN>-<slug>.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md"`, section **Code story**), is a claim too.
where the story is, by mode :: In Full mode it is in the PR diff; in Silent mode it is in the Workflow folder, under the same tickets root as the Evidence lines, and the diff has none.
what to check in the story :: Check three things: every statement of the story holds in the code; its fragments quote the PR's latest head (`"${CLAUDE_PLUGIN_ROOT}/bin/story-check" --repo <the PR's worktree> --head <head> <story>` exits 0); and no field gives a reason in place of `not recorded` (in a story in another language, its word for it) that neither the ticket, the spec, the diff nor the report holds — such a reason is invented.
a wrong story statement weighs as a code defect :: A statement of the story that does not hold is a finding of the same weight as a defect in the code: an unconfirmed claim, with its step and the `file:line` that refutes it.
EOF
section "$DOC_LENS" | grep -qiE 'worfy|english|russian|translat' \
    && bad "reviewer, lens documentation: names a project or a language" \
    || ok "reviewer, lens documentation: names no project and no language"

# --- reviewer: a clean review is an outcome; a defect, no evidence, a broken environment ---------
# worfy-adaptive-rules/04. The qmd rule stays as it was: item A4 was rejected by the paid run of worfy-adaptive-rules/18.
rv "qmd before a finding, unchanged" 'Before you call something a finding, ask `qmd` whether it has already been decided'
# C2: a clean review counts when it names the claims it tried to refute and with what; it sits next to the task.
rv "a clean review is a full outcome" '**A clean review is a full outcome**, not a failure to find something.'
rv "a clean review names the refuted claims with an exit code or a path:line" \
    'It counts when the answer names the important claims of the change you tried to refute and what you tried each with: a command with its exit code or a `path:line` (the `tried:` lines of the answer format).'
rv "a finding: scenario, consequence and evidence" 'A finding names the scenario, its consequence and the evidence, as the answer format below asks.'
rv "a clean review keeps the six checks" \
    'A clean review keeps every check below: what the change removed, both sides of a call, the local build and feature flags, the intent of the ticket, the scope of the diff, the narrow repeat round.'
task_at="$(grep -n 'Your job is to refute the claim "everything is fine"' "$AGENTS/reviewer.md" | head -n 1 | cut -d: -f1)"
clean_at="$(grep -n '^\*\*A clean review is a full outcome\*\*' "$AGENTS/reviewer.md" | head -n 1 | cut -d: -f1)"
qmd_at="$(grep -n '^Before you call something a finding, ask `qmd`' "$AGENTS/reviewer.md" | head -n 1 | cut -d: -f1)"
[ -n "$task_at" ] && [ -n "$clean_at" ] && [ -n "$qmd_at" ] && [ "$task_at" -lt "$clean_at" ] && [ "$clean_at" -lt "$qmd_at" ] \
    && ok "reviewer: the clean-review paragraph follows the task, before the qmd paragraph" \
    || bad "reviewer: the clean-review paragraph is not between the task and qmd (lines [$task_at] [$clean_at] [$qmd_at])"
# The six checks the clean review keeps, one phrase each.
rv "kept: what the change removed" '**A separate lens that is rarely assigned but must always be asked: what did the change remove.**'
rv "kept: both sides of a call" 'When the other side is readable — it is in the repository or in the dependencies on disk — read it before you conclude'
rv "kept: the local build" '- **A broken local build or run.**'
rv "kept: feature flags" '- **A leak from behind a feature flag.**'
rv "kept: the intent of the ticket" '**Intended breakage is not a finding.** When the ticket says the change removes a check'
rv "kept: the scope of the diff" '**Scope — the change, not the code around it.**'
rv "kept: the narrow repeat round" '**A repeat round.** If the brief says this is a review after a rework round'
# C6: the answer format knows three kinds of lines.
FORMAT="$(awk '/^Answer format — /{s=1} s && /^## /{exit} s' "$AGENTS/reviewer.md")"
fmt() { if in_text "$FORMAT" "$2"; then ok "reviewer, answer format: $1"; else bad "reviewer, answer format: $1 — no '$2'"; fi; }
fmt "a defect is a finding" '- `path:line: [high|med|low] <defect>; scenario:'
fmt "the no-evidence line" '- `no evidence: <what> — <why>`: evidence you needed is missing or could not be got.'
fmt "required evidence missing is a refusal" \
    'When the brief, the ticket or the profile requires it (screenshots, a log, Evidence lines), it is a refusal: `REJECTED: no evidence: <what> — <why>`, under the lens implementer'"'"'s report as the verdict line;'
fmt "the environment line is no code defect" '- `environment: <what failed> — <the error line>`: a broken environment, on its own not a defect of the code;'
fmt "gate 3 and 127 stay a refusal" 'a gate exit 3 or 127 stays `REJECTED: gate 3 — …` (lens implementer'"'"'s report);'
fmt "the verifier counts the commands it took from the gate" \
    '- under the lens implementer'"'"'s report, a line `commands: <claimed> claimed, <from gate> from gate, <run again> run again`;'
fmt "a clean answer lists what it tried" '- for a clean answer, a line per important claim you tried to refute: `tried: <claim> — <command and exit code | path:line>`;'
# The UI paragraph: a build or Playwright that does not come up is an environment line, never a severity.
UI="$(awk '/^\*\*UI ticket — screenshots in both themes\.\*\*/{s=1} s && /^$/{exit} s' "$AGENTS/reviewer.md")"
[ -n "$UI" ] && ! printf '%s\n' "$UI" | grep -qE '\[(high|med|low)\]' \
    && ok "reviewer, UI paragraph: a missing screenshot gets no severity" \
    || bad "reviewer, UI paragraph: names a severity for screenshots that could not be taken (or is missing)"
for p in 'If you could not take them: Playwright does not install, or the build fails on the base branch too — an `environment:` line with the error line, not a defect of the code;' \
    'a build that fails only with the diff is a defect of the diff, a finding;' \
    'you do not know the address — a `no evidence: screenshots — <why>` line.' \
    'When the brief, the ticket or the profile requires the screenshots, either way the answer carries `REJECTED: no evidence: screenshots — <why>`.' \
    'Neither is a "could not verify" line: screenshots can be automated'; do
    if in_text "$UI" "$p"; then ok "reviewer, UI paragraph: '$p'"; else bad "reviewer, UI paragraph: no '$p'"; fi
done
# The Code story lives in the lens documentation and nowhere in the lens implementer's report but its pointer.
section "$REPORT_LENS" | grep -qF 'story-check' \
    && bad "reviewer, lens implementer's report: still carries the Code story checks" \
    || ok "reviewer, lens implementer's report: the Code story checks moved out"

# --- implementer: a feature page is not outside the trail ---------------------------------------
# The whole bullet, as the lens above: a sentence moved out of it or added to it fails. The definition
# holds it because a ticket with no skill never reads the step of ship-ticket that asks for the page edit.
TRAIL_BULLET="$(awk '/^- Edit only the files/ { s = 1; print; next } s && /^- / { exit } s' "$AGENTS/implementer.md" | tr '\r\n' '  ' | tr -s ' ' | sed 's/ $//')"
TRAIL_WANT='- Edit only the files in the ticket'"'"'s trail (section `tickets.trail_section`), those named in the brief, and a page of `docs.feature_pages` when the change alters behaviour it describes, even without a skill; anything else outside the trail is a question for the orchestrator, not an edit on your own initiative. What you notice along the way goes into the report, field `out_of_scope`, not into the diff.'
[ "$TRAIL_BULLET" = "$TRAIL_WANT" ] && ok "implementer: the trail bullet, whole, allows a page of docs.feature_pages" \
    || bad "implementer: the trail bullet is not exactly: $TRAIL_WANT (got: $TRAIL_BULLET)"

# The Profile contract points at the descriptions (harness/profiles/README.md, the row of review.lenses).
README="${PROFILES_README_FILE:-$ROOT/profiles/README.md}"
LENSES_ROW='the project'"'"'s review lenses; the orchestrator gives each reviewer one. What a lens looks for is described in `agents/reviewer.md`, section "Lens descriptions"; a description applies to the lens of the same name, and a lens that has no description there is read by its name |'
if [ ! -f "$README" ]; then bad "profiles/README.md not found at $README"
elif grep -F -- '| `review.lenses` | strings |' "$README" | grep -qF -- "$LENSES_ROW"; then ok "profiles/README.md: the row of review.lenses points at the lens descriptions"
else bad "profiles/README.md: the row of review.lenses has no '$LENSES_ROW'"; fi

# --- 14. Evidence lines: who writes which, and the privacy check before a push by hand ----------
# An Evidence line is a nested list item under an item of the ticket's "done" section (bin/TICKETS.md,
# "Evidence"). The implementer writes test-run, gate and commit lines with `ticket evidence` before
# its PR and numbers its claims; the reviewer checks the lines, writes none and knows where they are
# in Silent mode; the orchestrator gives land the review and ci-check lines in prs[].evidence (Full
# mode) or writes them itself in the Workflow folder (Silent mode, no documents PR); the owner's word
# and a checked screenshot are owner-check and screenshot lines; a documents PR pushed by hand passes
# evidence-check --changed first. The section heading comes from the profile: no agent or skill
# spells out the Russian one.
SK="$ROOT/skills"
FINISH="$SK/ship-ticket/implementer-finish.md" REPORT="$SK/ship-ticket/implementer-report.md"
GUI="$SK/ship-ticket/step-6-manual-gui-checks.md" MERGE="$SK/ship-ticket/step-9-merge.md"
CLOSE="$SK/ship-ticket/step-11-close.md" EWS="$EW_REF"
ev() { if flat_has "$1" "$3"; then ok "$2: '$3'"; else bad "$2: no '$3'"; fi; } # $1 = file, $2 = label, $3 = literal text
# The definition itself names the command: the step file is read only at step 6.
grep -F 'skills/ship-ticket/implementer-finish.md` at this step' "$ROOT/agents/implementer.md" | grep -qF '`ticket evidence`' \
    && ok "implementer.md: the finish pointer names ticket evidence" || bad "implementer.md: the finish pointer does not name ticket evidence"
IM="$AGENTS/implementer.md"
for p in 'Evidence lines first, before the PR' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN>` prints them with their numbers' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> <kind> pass --ref '"'"'<ref>'"'"'; echo "EXIT=$?"' \
    'The quotes around `<ref>` are single: in double quotes the shell runs what stands in backticks.' \
    '`test-run` — a test command' '`gate` — the gate of step 5' '`commit` — the item is the change itself' \
    '`--sha` defaults to `HEAD`, so commit the change before step 5, or pass `--sha <that commit>`.' \
    'names no host, no user name in a path, no email and no token' \
    'A manual item (`tickets.manual_mark`) gets no line from you,' \
    'An item no check of yours proved gets no line and goes into `not_verified`.' \
    'the lines go into the PR diff and the review.' \
    'In Silent mode `ticket` writes them into the ticket file in the Workflow folder, and the branch gets nothing.'; do
    ev "$IM" "implementer, the Evidence lines" "$p"
done
for p in 'each claim that proves an item carries its number in `item`' \
    '`item` — the number of the item of `tickets.done_section` the claim proves' '`null` for a claim that proves no item'; do
    ev "$IM" "implementer, the report" "$p"
done
RV="$AGENTS/reviewer.md"
for p in 'in Silent mode they are in the ticket file in the Workflow folder' '`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints' \
    'You write no Evidence lines yourself.'; do
    ev "$RV" "reviewer, the Evidence lines" "$p"
done
for p in '`prs[].evidence`' '`pass` for `VERIFIED`, `fail` for `REJECTED`' '`ref` `PR #<N>`' '`ci-check`' \
    'a line on the branch after CI would make a new head and one more CI run' \
    'Silent mode (no documents PR): after the verdict and the CI, before `ticket done`, the orchestrator writes them itself' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> review pass --ref "PR #<N>" --sha <head>' \
    'ci-check pass --ref "<run URL>" --platform ci --sha <head>' 'into the ticket file in the Workflow folder'; do
    ev "$MERGE" "ship-ticket step 9" "$p"
done
for p in '`prs[].evidence`' '{"item": <n>, "kind": "review", "verdict": "pass", "ref": "PR #<N>"}' \
    '{"item": <n>, "kind": "ci-check", "verdict": "pass", "ref": "<URL of the final check'"'"'s run on the head>"}' \
    'In Silent mode `land` opens no documents PR (`ticket done` is the orchestrator'"'"'s, in the Workflow folder), and the Evidence lines are the orchestrator'"'"'s too' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> review pass --ref "PR #<N>" --sha <head>' \
    'into the ticket files in the Workflow folder'; do
    ev "$EWS" "epic-wave, Merge with land" "$p"
done
# The recipe that adds prs[].evidence to a state file of land: its line of the skill, run on a fixture
# state file with the placeholders filled in, leaves the entries in the shape land checks.
RECIPE_EV="$(grep -F "node -e 'const fs = require(\"fs\"), [file, n, ...add]" "$EWS" | head -n 1 | sed 's/^`//; s/`$//')"
if [ -z "$RECIPE_EV" ]; then bad "epic-wave: no recipe that adds prs[].evidence to the state file"
else
    printf '%s\n' '{"tickets_root": ".scratch", "prs": [{"number": 7, "epic": "demo", "ticket": "02", "head": "abc1234", "checks": []}]}' >"$T/land-state.json"
    run_ev="${RECIPE_EV//<state file>/$T/land-state.json}"; run_ev="${run_ev//<N>/7}"; run_ev="${run_ev//<n>/1}"; run_ev="${run_ev//<run URL>/https://example.com/run/1}"
    out="$(bash -c "$run_ev" 2>&1)"
    got="$(jq -c '.prs[0].evidence' "$T/land-state.json" 2>&1)"
    [ "$out" = "EXIT=0" ] && [ "$got" = '[{"item":1,"kind":"review","verdict":"pass","ref":"PR #7"},{"item":1,"kind":"ci-check","verdict":"pass","ref":"https://example.com/run/1","platform":"ci"}]' ] \
        && ok "epic-wave: the prs[].evidence recipe adds a review and a ci-check entry to the PR" \
        || bad "epic-wave: the prs[].evidence recipe: [$out] [$got]"
    out="$(bash -c "${run_ev// 7 / 8 }" 2>&1)"
    [[ "$out" == *'no PR #8 in '* && "$out" == *'EXIT=1' ]] && ok "epic-wave: the prs[].evidence recipe refuses a PR the state file lacks" \
        || bad "epic-wave: the prs[].evidence recipe on a missing PR: [$out]"
fi
# The review step of a Code story: the orchestrator gives land the saved verdict in prs[].verdict (Full mode), or
# appends the step itself in the Workflow folder (Silent mode, no documents PR).
# The saved verdict is the posted one with its groups — a PR comment in Full mode, the last `gate:` round of the ticket
# file in Silent mode, never a `gate: MAX-REVIEW:` line — with the "could not verify" lines of the verifier's answer
# (section 3 saves it under a fixed name) under it; the answer itself holds this machine's paths and is not quoted. The
# fragments follow land's rule: the verified head's lines, found in the merged head, never the verdict's numbers there.
for p in '**The review step of the Code story**' '`prs[].verdict`' '"${CLAUDE_PLUGIN_ROOT}/bin/verdict" "$R" >"<scratchpad>/verdict-<N>.md"; echo "EXIT=$?"' \
    'Save the answer to `<scratchpad>/verify-<N>-answer.md` (`<N>` the PR number; each round overwrites it, and the review step of the Code story reads its "could not verify" lines)' \
    'Its source is the posted verdict with its groups — in Full mode the PR comment, in Silent mode the last `gate:` line of the ticket file in the Workflow folder with the group lines after it, the prefix `gate: ` dropped' \
    'and the `gate: MAX-REVIEW:` lines skipped — and under it the "could not verify" lines of the verifier'"'"'s answer `<scratchpad>/verify-<N>-answer.md` (section 3)' \
    'The answer itself is not quoted: it holds what the verifier ran, with this machine'"'"'s paths.' \
    'A="<scratchpad>/verify-<N>-answer.md"' \
    'a line with personal data (the privacy check of the documents PR) replaced by the note `[line <k> of the verdict is not quoted: personal data (<rules>)]`' \
    'the head `land` merged, `prs[].result.head` of the state file' 'a block the merged head does not hold (a rebase changed a line of it) is not quoted' \
    'nor is a block with personal data, nor anything when the verified head cannot be read' \
    'The step changes no anchor of the story: the commit that added the story to the main branch stays its anchor.' \
    'A PR without a story or without `verdict`, a story that has the step already, and a story red at the merged head before the step get nothing.' \
    'by the rule of a fragment above — the numbers of the verdict are those of `<head>`, so read the lines there and give them the numbers they have in the merged head `prs[].result.head`, never the verdict'"'"'s numbers in the merged head.' \
    'In Silent mode `land` does not append the step and prints `review step of #N is the orchestrator'"'"'s (tickets outside the repository)`.' \
    'After that run, before `ticket done`, append it yourself to the story in the Workflow folder' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/story-check" --repo <repo> --head <merged head> <story>; echo "EXIT=$?"'; do
    ev "$EWS" "epic-wave, the review step" "$p"
done
# The epic story: before land, land --epic-story tells whether the state file holds the epic's last PR with code; then
# an agent writes the story (its input, its output by bin/TICKETS.md, a green story-check) and prs[].files hands the
# ready file to land, which puts it into the documents PR (Silent mode: the Workflow folder).
for p in '**The epic story**' '"${CLAUDE_PLUGIN_ROOT}/bin/land" <state file> --epic-story; echo "EXIT=$?"' \
    'epic story of <epic> is due: #<N> (<epic> <NN>) is its last PR with code' \
    'a ticket whose header says `Who: owner` (the owner'"'"'s acceptance) does not count, open or not' \
    'start an agent with the `Agent` tool — a Subagent of the orchestrator, seen on the Canvas like any other' \
    'the epic'"'"'s `spec.md`, the saved verdicts `<scratchpad>/verdict-<N>.md`' \
    'one chapter per PR with five to ten main steps over the whole story, the step `Seams between tickets` with one item per handoff' \
    'and `Check yourself` with two or three questions' 'the agent reads its diff and says in `Start` which chapters come from a diff' \
    '--pr-head <N>=<head>… <story>; echo "EXIT=$?"`, one `--pr-head` per chapter' '`prs[].files`' \
    'before the privacy check `evidence-check`: red — the documents PR waits red and nothing is committed or pushed' \
    'The story waits while another PR of the epic in the state file is not merged: the documents PR waits with it' \
    'a different `story.md` there, or a symbolic link on the path, is never overwritten: the documents PR waits red' \
    'In Silent mode there is no documents PR: `land` copies the file into the Workflow folder'; do
    ev "$EWS" "epic-wave, the epic story" "$p"
done
# The recipe that adds prs[].files: its line of the skill, run on a fixture state file, gives the PR the entry land reads.
RECIPE_FILES="$(grep -F "node -e 'const fs = require(\"fs\"), path = require(\"path\"), [file, n, epic, story]" "$EWS" | head -n 1 | sed 's/^`//; s/`$//')"
if [ -z "$RECIPE_FILES" ]; then bad "epic-wave: no recipe that adds prs[].files to the state file"
else
    printf '%s\n' '{"tickets_root": ".scratch", "prs": [{"number": 7, "epic": "demo", "ticket": "02", "head": "abc1234", "checks": []}]}' >"$T/land-files.json"
    run_files="${RECIPE_FILES//<state file>/$T/land-files.json}"; run_files="${run_files//<N>/7}"; run_files="${run_files//<epic>/demo}"; run_files="${run_files//<scratchpad>/$T}"
    out="$(bash -c "$run_files" 2>&1)"
    got="$(node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const f = s.prs[0].files; process.stdout.write(JSON.stringify([f.length, f[0].path, require("path").isAbsolute(f[0].from), require("path").basename(f[0].from)]))' "$T/land-files.json" 2>&1)"
    [ "$out" = "EXIT=0" ] && [ "$got" = '[1,"demo/story.md",true,"epic-story-demo.md"]' ] \
        && ok "epic-wave: the prs[].files recipe gives the PR <epic>/story.md from the absolute path of the ready file" \
        || bad "epic-wave: the prs[].files recipe: [$out] [$got]"
fi
# The Silent-mode source: the awk line of the skill, run on a ticket file with two recorded rounds, gives the last round
# without its `gate: ` prefix — a text bin/verdict reads as a verdict.
RECIPE_GATE="$(grep -F "awk 'BEGIN { while ((getline l < ARGV[1]) > 0) { if (l ~ /^gate: " "$EWS" | head -n 1 | sed 's/^ *//; s/ "\$f" >"\$[AR]"$//')"
if [ -z "$RECIPE_GATE" ]; then bad "epic-wave: no awk line that takes the last gate: verdict of a ticket file"
else
    printf '%s\n' '# 02 — demo' '' '## Result' '' 'gate: REJECTED: a.ts:3 — the total drifts' 'Consider: b.ts:9 — a name' 'Review depth: medium — argument' \
        'Review tokens: not measured' '' 'gate: VERIFIED — 2026-11-16' 'Noted: c.ts:4 — kept as it is' 'Review depth: medium — argument' 'Review tokens: 1200' '' \
        'gate: MAX-REVIEW: VERIFIED — 2026-11-16' 'Noted: d.ts:1 — the max review kept it' '' 'The result goes on.' >"$T/silent-ticket.md"
    got="$(bash -c "$RECIPE_GATE \"\$1\"" _ "$T/silent-ticket.md" 2>&1)"
    want="$(printf '%s\n' 'VERIFIED — 2026-11-16' 'Noted: c.ts:4 — kept as it is' 'Review depth: medium — argument' 'Review tokens: 1200')"
    printf '%s\n' "$got" >"$T/silent-review.md"
    vd="$(node "$ROOT/bin/verdict" "$T/silent-review.md" 2>&1)"; vd_rc=$?
    [ "$got" = "$want" ] && [ "$vd_rc" = 0 ] && [ "$vd" = "$want" ] \
        && ok "epic-wave: the Silent-mode awk line gives the last gate: round, prefix dropped, a MAX-REVIEW line skipped, and bin/verdict reads it" \
        || bad "epic-wave: the Silent-mode awk line: [$got] verdict exit $vd_rc [$vd]"
fi
# The answer's "could not verify" lines go under the posted verdict; what the verifier ran (this machine's paths) does not.
RECIPE_CNV="$(grep -F '[ -s "$A" ] && grep ' "$EWS" | head -n 1)"
if [ -z "$RECIPE_CNV" ]; then bad "epic-wave: no line that adds the answer's could-not-verify lines to the posted verdict"
else
    printf '%s\n' 'VERIFIED' 'Noted: c.ts:4 — kept as it is' >"$T/cnv-review.md"
    printf '%s\n' 'VERIFIED' 'ran: cd /tmp/w && pnpm test — exit 0' 'Could not verify: the coupon path, no fixture' >"$T/cnv-answer.md"
    bash -c "A=\"\$1\"; R=\"\$2\"; $RECIPE_CNV" _ "$T/cnv-answer.md" "$T/cnv-review.md" >/dev/null 2>&1
    want="$(printf '%s\n' 'VERIFIED' 'Noted: c.ts:4 — kept as it is' 'Could not verify: the coupon path, no fixture')"
    [ "$(cat "$T/cnv-review.md")" = "$want" ] \
        && ok "epic-wave: the recipe adds the answer's could-not-verify line under the posted verdict, not what was run" \
        || bad "epic-wave: the could-not-verify line: [$(cat "$T/cnv-review.md")]"
fi
RECIPE_VD="$(grep -F "node -e 'const fs = require(\"fs\"), path = require(\"path\"), [file, n, verdict]" "$EWS" | head -n 1 | sed 's/^`//; s/`$//')"
if [ -z "$RECIPE_VD" ]; then bad "epic-wave: no recipe that sets prs[].verdict in the state file"
else
    printf '%s\n' '{"tickets_root": ".scratch", "prs": [{"number": 7, "epic": "demo", "ticket": "02", "head": "abc1234", "checks": []}]}' >"$T/land-verdict.json"
    run_vd="${RECIPE_VD//<state file>/$T/land-verdict.json}"; run_vd="${run_vd//<N>/7}"; run_vd="${run_vd//<scratchpad>/$T/pad}"
    out="$(bash -c "$run_vd" 2>&1)"
    got="$(jq -r '.prs[0].verdict' "$T/land-verdict.json" 2>&1)"
    want="$(node -p 'require("path").resolve(process.argv[1])' "$T/pad/verdict-7.md")"
    [ "$out" = "EXIT=0" ] && [ "$got" = "$want" ] && ok "epic-wave: the prs[].verdict recipe gives the PR the absolute path of the saved verdict" \
        || bad "epic-wave: the prs[].verdict recipe: [$out] [$got] want [$want]"
fi
ev "$IM" "implementer, the Evidence lines" '`EXIT=1` — an argument error (an unknown flag, or a flag without its value), and nothing was written either.'
for p in 'owner-check pass --ref "<date>: <the owner'"'"'s word>" --copy <copy>' \
    'screenshot pass --ref '"'"'`<path relative to the ticket file>`'"'"' --copy <copy> --scrub <YYYY-MM-DD>' \
    'with no file there, or a symbolic link, `ticket` refuses the line (`EXIT=2`)' \
    'once a person has checked its pixels' '`--scrub` is the date of that check, and a screenshot line needs it' \
    'A screenshot no person has checked yet gets no line and is not committed'; do
    ev "$GUI" "ship-ticket step 6, manual items" "$p"
done
# Skill owner-check writes the owner-check line: only on the owner's word, the verdict as the owner gave it, through
# ticket evidence in the one form, the words never in a shell command, and the privacy check before the push of its
# documents PR. Its block itself is run by owner-check.test.sh.
OCS="$SK/owner-check/SKILL.md"
for p in 'Never tick an item without the owner'"'"'s word' \
    'not on your own look at the app, not on a test run, not on another agent'"'"'s report' \
    'Never write `pass` on a Fail: the verdict is the one the owner gave, word for word, even when you think the item works.' \
    'ticket evidence <epic> <NN> <item> owner-check <pass|fail> --ref "<YYYY-MM-DD>: <the owner'"'"'s words>" --platform <p> --copy <c> [--sha <s>]' \
    'Never paste the words into a shell command' 'Tell the owner which kinds were replaced, never the values.' \
    'the lines of one day go into one documents PR' 'node "${CLAUDE_PLUGIN_ROOT}/bin/evidence-check" --changed; echo "EXIT=$?"' \
    'do not push until it is 0'; do
    ev "$OCS" "owner-check skill" "$p"
done
# When an item needs a picture: three cases (how it looks — a screenshot in both themes; motion — a clip
# with its contact sheet; anything else — none, a test proves it), pictures only from a fixture build
# through the e2e runner, and scrub: only after every frame of the sheet is checked. The implementer's
# Evidence lines (implementer-finish.md, read at its step 6) carry the same rule in one line, with the
# pointer to the step file.
for p in '**When an item needs a picture.**' 'it is about **how something looks**' \
    'a screenshot of the app'"'"'s window in both themes (light and dark), Evidence kind `screenshot`' \
    'it is about **motion** — an animation, a drag, a sequence over several screens, timing' \
    'a clip with its contact sheet next to it (one frame a second, the second under each frame), Evidence kind `video`' \
    '**anything else** gets no picture: a test with its exit code proves it.' \
    'A picture comes only from your own build with fixture data' 'taken through the project'"'"'s e2e test runner' \
    'never from an installed or stable copy of the app' \
    '`scrub:` goes on its line only after every frame of the contact sheet has been checked (for a screenshot, the screenshot itself)' \
    'For a clip of such a fixture build that check may be the agent'"'"'s own' \
    'The sheet covers the scenario only: the app'"'"'s start and quit at both ends of the clip are not on it' \
    'An agent'"'"'s own look is no such proof, with one exception: a clip of the fixture build whose every contact sheet frame the agent itself has checked gets the agent'"'"'s `video` line with `scrub:`' \
    'and the owner looks at such clips by sample.'; do
    ev "$GUI" "ship-ticket step 6, when a picture" "$p"
done
ev "$IM" "implementer, the Evidence lines, the exception for a fixture clip" \
    'A manual item (`tickets.manual_mark`) gets no line from you, except the `video` line of a clip of the fixture build whose every contact sheet frame you have checked'
ev "$IM" "implementer, the Evidence lines, when a picture" \
    'an item about how something looks gets a screenshot of the app'"'"'s window in both themes (`screenshot`), an item about motion a clip with its contact sheet (`video`), any other item none, since a test with its exit code proves it'
ev "$IM" "implementer, the Evidence lines, when a picture" 'Which build, and when `scrub:` goes on the line: the manual GUI checks of `/worfy:ship-ticket`, step 6.'
# A Check recipe: the skill and the finish of the implementer send to its paragraph for any manual item, a decision too;
# one is written only where worfy reads it; and the picture of one is the agent's to check, under an item that is not
# manual, so that its line never closes the manual item without the owner. Both places on screenshots say the exception.
for f in "$SK/ship-ticket/SKILL.md" "$FINISH"; do
    ev "$f" "$(basename "$f"), a manual item" 'The ticket has an item with the manual mark, a decision too:'
    ev "$f" "$(basename "$f"), a manual item" 'read "A Check recipe for a manual item"'
done
for p in '**A Check recipe for a manual item.**' \
    'write one only when worfy runs this session: `printenv WORFY_STATUS_BY_APP` prints `1`' \
    'and so it may for a picture of such a build that a Check recipe shows' 'any other screenshot, and a clip of anything else, waits for a person' \
    'no Machine, host or user name, no path of a home folder, no terminal text that must not be public' \
    '`<item>` is an item **without** the manual mark, the one the picture or the recipe serves' \
    'Never under the manual item itself: that line would prove it, and the owner would not be asked.' \
    'The one exception is a picture of a Check recipe from your own build with fixture data'; do
    ev "$GUI" "ship-ticket step 6, a Check recipe" "$p"
done
EC_RUN='node "${CLAUDE_PLUGIN_ROOT}/bin/evidence-check" --changed; echo "EXIT=$?"'
for f in "$CLOSE" "$EWS"; do
    for p in 'Before the push of a documents PR the session makes by hand' "$EC_RUN" \
        '`EXIT=1` — fix each finding' 'and do not push until it is 0' '`EXIT=2` — the check did not run: no push'; do
        ev "$f" "$(basename "$(dirname "$f")")/$(basename "$f"), documents PR by hand" "$p"
    done
done
# The heading of the "done" section is `tickets.done_section` of the profile; the Russian one is
# spelled here by its code points, so this file stays without Cyrillic.
for f in "$ROOT/agents/implementer.md" "$ROOT/agents/reviewer.md" "$FINISH" "$REPORT" "$GUI" "$MERGE" "$CLOSE" "$EWS"; do
    hit="$(perl -CSD -ne 'print "$.: $_" if /\x{0413}\x{043E}\x{0442}\x{043E}\x{0432}\x{043E}, \x{043A}\x{043E}\x{0433}\x{0434}\x{0430}/' "$f")"
    [ -z "$hit" ] && ok "$(basename "$f"): no section heading spelled out in Russian" || bad "$(basename "$f"): the Russian section heading: $hit"
done
# The pointers of these texts lead somewhere: a file of this plugin's skills by path, a step of
# ship-ticket, a section of epic-wave. A skill of another plugin (skills/<name>/ without the plugin
# root) is not this check's business.
for f in "$ROOT/agents/implementer.md" "$ROOT/agents/reviewer.md" "$FINISH" "$REPORT" "$GUI" "$MERGE" "$CLOSE" "$EWS"; do
    n="$(basename "$(dirname "$f")")/$(basename "$f")"; miss=""
    for p in $(grep -oE '\$\{CLAUDE_PLUGIN_ROOT\}/skills/[a-z-]+/[A-Za-z0-9._-]+\.md' "$f" | sed 's|^${CLAUDE_PLUGIN_ROOT}/||' | sort -u); do
        [ -f "$ROOT/$p" ] || miss="$miss $p"
    done
    for s in $(tr '\n' ' ' <"$f" | grep -oE '`/worfy:ship-ticket`, step [0-9]+' | grep -oE '[0-9]+$' | sort -u); do
        grep -qE "^## $s\. " "$SK/ship-ticket/SKILL.md" || miss="$miss ship-ticket-step-$s"
    done
    for s in $(tr '\n' ' ' <"$f" | grep -oE '`/worfy:epic-wave`, section [0-9]+' | grep -oE '[0-9]+$' | sort -u); do
        grep -qE "^## $s\. " "$EWS" || miss="$miss epic-wave-section-$s"
    done
    [ -z "$miss" ] && ok "$n: every skill file, ship-ticket step and epic-wave section it names exists" \
        || bad "$n: names what is not there:$miss"
done

# The Code story of a ticket's PR (skills/ship-ticket/story-pr.md): the implementer writes it before the PR when
# code_stories.pr is on, checks it with story-check, commits it in the same PR (Silent mode: the Workflow folder),
# names its path in the report; step 8 links it from the PR description through --body-file. The text asks for
# decisions and evidence: a request to keep a log of how the model thinks is answered by the API with a refusal
# (reasoning_extraction), so those words never come back into the skill or an agent.
STORY="$SK/ship-ticket/story-pr.md" STEP8="$SK/ship-ticket/step-8-pr-and-ci.md" SILENT_IM="$SK/ship-ticket/implementer-silent-mode.md"
for p in 'decisions and the evidence for them' '`not recorded`' 'Never fill it with a guess.' 'Order of explanation, not of files.' \
    'The first step is `What was wrong`' '`What was deliberately not changed` and `How it was checked`' \
    'one to three code steps for a small PR, up to ten for a large one' 'the language of `language.reports`' \
    '<tickets root>/<epic>/stories/<NN>-<slug>.md' '"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root' '--field code_stories.pr` prints `on`' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/story-check" <story>; echo "EXIT=$?"' 'commit the story on your branch, in the same PR' \
    'commit the code first and write the story after' '--repo <your worktree> <story>' \
    'update the story together with the code and run `story-check` again on the new head' \
    'the branch gets nothing' '`land` does not merge a ticket'"'"'s PR without its story or with a red `story-check`' \
    '`Why here` holds only what the ticket, the spec, an ADR or the diff records' \
    'the place is named in the ticket; the reason for the rule is `not recorded` unless the ticket, the spec, an ADR or the diff records it' \
    'Never guess who calls the code, what else uses it, or a motive.'; do
    ev "$STORY" "ship-ticket story-pr.md" "$p"
    ev "$IM" "implementer (as read in full), the Code story" "$p"
done
for p in 'The Code story of the PR, after the Evidence lines and before the PR' '--field code_stories.pr` prints `on`' \
    '"${CLAUDE_PLUGIN_ROOT}/bin/story-check"' 'commit it in the same PR' '`story-pr.md` next to this file, which your definition names at its step 6'; do
    ev "$FINISH" "implementer-finish.md, the Code story" "$p"
done
ev "$REPORT" "implementer-report.md, the Code story" '`Code story: <story path>`'
ev "$IM" "implementer (as read in full), the Code story" '`Code story: <story path>`'
for p in 'The Code story of the PR comes first.' 'Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/story-pr.md` before `gh pr create`' \
    'the section `## Code story`' 'through `--body-file`' 'gh pr edit <N> --body-file <scratchpad>/pr-<N>-story-body.md'; do
    ev "$STEP8" "ship-ticket step 8, the link to the story" "$p"
done
ev "$SILENT_IM" "implementer Silent mode, the Code story" 'it lies in the Workflow folder, the branch never gets it'
grep -qF 'the Code story of the PR (with `code_stories.pr` on)' "$ROOT/agents/implementer.md" \
    && ok "implementer.md: the finish pointer names the Code story" || bad "implementer.md: the finish pointer does not name the Code story"
# No request for a log of the model's thinking, in any ship-ticket file or agent definition.
leak="$(grep -rniE 'reasoning log|running log of (its|your|the) reasoning|log of (its|your) reasoning' "$SK/ship-ticket" "$ROOT/agents" 2>/dev/null)"
[ -z "$leak" ] && ok "no ship-ticket file or agent asks for a reasoning log" || bad "a request for a reasoning log: $leak"

# Agent review of worfy: the Team reviewer's template and /worfy:code-review each carry the section
# worfy runs them by, which binds the draft to bin/pr-review-draft and makes the verdict only a suggestion; the diff
# and the lines are those of the named commit, which must exist after the fetch. A copy of
# each without one of these sentences must fail the same check (the mutant below).
AR_HEAD='When worfy runs you for Agent review' # a heading of level 2 or 3
AR_SENTENCES='only through `bin/pr-review-draft`
The verdict is only a suggestion
Never write or create the draft file yourself.
Nothing goes to GitHub: no `gh api` write
End with `done`, also when
`Review the commit <sha>`
not `gh pr diff`
still missing after the fetch'
# agent_review_ok FILE: 0 when FILE has the section and every sentence of AR_SENTENCES inside it.
agent_review_ok() {
    local sec s
    sec="$(awk -v h="$AR_HEAD" '$0 == "## " h || $0 == "### " h { s = 1; next } s && /^##?#? / { exit } s' "$1" | tr '\r\n' '  ' | tr -s ' ')"
    [ -n "$sec" ] || return 1
    while IFS= read -r s; do
        [ -z "$s" ] && continue
        printf '%s\n' "$sec" | grep -qF -- "$s" || return 1
    done <<EOF
$AR_SENTENCES
EOF
}
for f in "$SK/human-review-setup/template/SKILL.template.md" "$SK/code-review/SKILL.md"; do
    name="${f#"$SK/"}"
    agent_review_ok "$f" && ok "$name: Agent review section binds the draft to bin/pr-review-draft" || bad "$name: no Agent review section with every sentence"
    # The section on one line under its heading: a sentence the file wraps over two lines is cut whole.
    { printf '## %s\n' "$AR_HEAD"; awk -v h="$AR_HEAD" '$0 == "## " h || $0 == "### " h { s = 1; next } s && /^##?#? / { exit } s' "$f" | tr '\r\n' '  ' | tr -s ' '; echo; } >"$T/agent-review-flat.md"
    while IFS= read -r s; do
        [ -z "$s" ] && continue
        strip "$T/agent-review-flat.md" "$s" >"$T/agent-review-mutant.md"
        agent_review_ok "$T/agent-review-mutant.md" && bad "$name: a copy without '$s' still passes" || ok "$name: a copy without '$s' fails"
    done <<EOF
$AR_SENTENCES
EOF
done
grep -qF '`### When worfy runs you for Agent review`' "$SK/human-review-setup/refresh.md" \
    && ok "human-review-setup refresh.md: Refresh adds the Agent review section" || bad "human-review-setup refresh.md: Refresh does not add the Agent review section"

# --- A manual item is one step for the owner ---------------------------------------------------
# The steps of an acceptance live in its ticket: a manual item is written for the
# owner, one step per item in the form "Do → Expect", with its needs: line; what the orchestrator
# prepares is items of the same ticket without the manual mark. The ticket template (to-tickets) and the
# manual checks of ship-ticket (step 6) carry the same sentences; a copy without any one of them fails.
MR_SENTENCES='**A manual item is written for the owner.**
One step per item: `Do: <what the owner does> → Expect: <what the owner should see>`, the two labels in the language of the project'"'"'s documents.
Under it goes a `needs: <platform> [<copy>]` line that names where the owner checks it.
A longer check is several such items, one per step, never one item with a list of steps.
What the orchestrator prepares before the owner'"'"'s steps (a sandbox, a fixture, an update of the stable copy) is not a manual item: it goes into the same ticket as items without the manual mark, before the step it serves.'
# manual_rule_ok FILE: 0 when FILE, its line breaks read as spaces, holds every sentence of MR_SENTENCES.
manual_rule_ok() {
    local s
    while IFS= read -r s; do
        [ -z "$s" ] && continue
        flat_has "$1" "$s" || return 1
    done <<EOF
$MR_SENTENCES
EOF
}
for f in "$SK/to-tickets/SKILL.md" "$GUI"; do
    name="${f#"$SK/"}"
    manual_rule_ok "$f" && ok "$name: a manual item is one Do → Expect step with needs:, the preparation items without the mark" \
        || bad "$name: no rule that a manual item is one Do → Expect step with needs: and the preparation is items without the mark"
    tr '\r\n' '  ' <"$f" | tr -s ' ' >"$T/manual-rule-flat.md"
    while IFS= read -r s; do
        [ -z "$s" ] && continue
        strip "$T/manual-rule-flat.md" "$s" >"$T/manual-rule-mutant.md"
        manual_rule_ok "$T/manual-rule-mutant.md" && bad "$name: a copy without '$s' still passes" || ok "$name: a copy without '$s' fails"
    done <<EOF
$MR_SENTENCES
EOF
done
# The ticket template shows such an item with its needs: line under the done section.
awk '/^<local-ticket-template>$/ { s = 1 } s { print } /^<\/local-ticket-template>$/ { exit }' "$SK/to-tickets/SKILL.md" >"$T/ticket-template.md"
grep -qF -- '- [ ] (manual) Do: <what the owner does> → Expect: <what the owner should see>' "$T/ticket-template.md" \
    && grep -qF -- '  - needs: mac stable' "$T/ticket-template.md" \
    && ok "to-tickets: the local ticket template shows a manual item with its needs: line" \
    || bad "to-tickets: the local ticket template shows no manual Do → Expect item with a needs: line"

# --- A manual item that waits only for the owner's look does not block the ticket --------------
# Skill epic-wave, section 2: a ticket whose only open step is the owner's look in a Stable copy after the next
# update is done after its merge, not blocked; section 5: the report counts such items, and once a week the
# orchestrator brings them to the owner on one Card built from `epic-status --manual-open`.
EW2="$(awk '/^## 2\. /{s=1} s && /^## 3\. /{exit} s' "$EW_REF")"
EW5="$(awk '/^## 5\. /{s=1} s && /^## How to resume/{exit} s' "$EW_REF")"
while IFS= read -r s; do
    in_text "$EW2" "$s" && ok "epic-wave section 2: '$s'" || bad "epic-wave section 2: no '$s'"
done <<'EOF'
**A manual item that waits only for the owner's look does not block the ticket.**
A manual item whose `needs:` line names a Stable copy (`mac stable`, `windows stable`) and whose step is only the owner's look is no stop for the owner
a step of the orchestrator's own that prepares the owner's look
a failed item whose rework ticket exists: that ticket carries it;
`Item <n> — pending evidence, PR #<N> merged`
an old line about the owner's look without the manual mark: it gets the mark and its `needs:` line first, so that `epic-status --manual-open` and the Acceptance view show it.
No item turns invisible. The item stays `[ ]` until an `owner-check` line ticks it, and the weekly Card (section 5) brings it to the owner.
EOF
# A step the owner performs blocks the ticket even with a `needs: mac stable` line: only a look does not (sign-in to
# real sites, colleagues' PRs and consent once passed an older text of the rule).
in_text "$EW2" 'Still `blocked`, whatever its `needs:` line says: a step the owner performs (sign-in, real accounts or data, consent, other people'"'"'s work such as colleagues'"'"' PRs), a question only the owner decides (money, deleted data, an irreversible step), and an item without which the next ticket cannot start.' \
    && ok "epic-wave section 2: a step the owner performs still blocks the ticket, whatever its needs: line" \
    || bad "epic-wave section 2: no rule that a step the owner performs (sign-in, real accounts, consent, other people's work) still blocks"
while IFS= read -r s; do
    in_text "$EW5" "$s" && ok "epic-wave section 5: '$s'" || bad "epic-wave section 5: no '$s'"
done <<'EOF'
`Manual items waiting for the owner: <N>`
"${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --manual-open
every unticked (`[ ]`) manual item of a `done` ticket of the project that no `owner-check`, screenshot or video has verified yet, whatever its `needs:` line says or without one (a failed item is left out: its rework ticket carries it)
**The weekly Card.** The first wave report of a week (Monday, or the first wave after it) also creates one Card for the owner
`/worfy:owner-check <epic> <NN> <item> <pass|fail> <platform> <copy> <sha|->`
A Fail opens a rework ticket by skill `owner-check`, as before.
EOF

# --- The Waves table of an audit and the frontier of an epic ------------------------------------
# "run wave N of epic X" takes row N of the Waves table, so an audit's spec has one row per wave, in the row form
# skill to-tickets writes. `epic-status <epic>` prints one Stage line; the tickets come from `epic-status --json`.
WAVE_ROW="$(grep -oE '\| <wave> \|[^`]*\|' "$ROOT/skills/to-tickets/SKILL.md" | head -n 1)"
AUDIT5="$(awk '/^## 5\. Waves/{s=1} s' "$ROOT/skills/continuous-audit/SKILL.md")"
[ -n "$WAVE_ROW" ] && in_text "$AUDIT5" "one row \`$WAVE_ROW\` per wave" \
    && ok "continuous-audit: the Waves table has the row of to-tickets, one per wave: $WAVE_ROW" \
    || bad "continuous-audit: section 5 lacks the Waves row of to-tickets, one per wave: [$WAVE_ROW]"
in_text "$AUDIT5" '| Wave | Tickets | Why |' && ! in_text "$AUDIT5" 'one row per ticket' && ! in_text "$AUDIT5" '| Ticket |' \
    && ok "continuous-audit: the Waves header is that of to-spec, no table by ticket" \
    || bad "continuous-audit: section 5 has no | Wave | Tickets | Why | header, or still a table by ticket"
CRITIC_READS="$(awk '/^## What you read/{s=1; next} /^## /{s=0} s' "$ROOT/agents/critic.md")"
FRONTIER="$(awk '/^- \*\*Frontier\*\*/{s=1; print; next} /^- /{s=0} s' "$ROOT/bin/TICKETS.md")"
for where in "critic.md" "TICKETS.md, Frontier"; do
    [ "$where" = critic.md ] && text="$CRITIC_READS" || text="$FRONTIER"
    flat_text="$(printf '%s' "$text" | tr -s '\r\n ' ' ')"
    printf '%s' "$flat_text" | grep -qE 'epic-status"? <epic>`? (lists|shows)' \
        && bad "$where: says that epic-status <epic> lists the tickets" \
        || ok "$where: does not say that epic-status <epic> lists the tickets"
    printf '%s' "$flat_text" | grep -qE 'epic-status"? --json`' && in_text "$text" '`state`' && in_text "$text" '`blockedNums`' \
        && printf '%s' "$flat_text" | grep -qE '`epic-status <epic>` prints (only|one) [^.]*Stage line' \
        && ok "$where: the frontier comes from epic-status --json, epic-status <epic> is the Stage line" \
        || bad "$where: no epic-status --json with state and blockedNums, or epic-status <epic> is not called the Stage line"
done

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
