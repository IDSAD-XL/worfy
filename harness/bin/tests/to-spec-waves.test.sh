#!/usr/bin/env bash
# The spec template of skill to-spec carries the waves section that skill epic-wave reads: on "run wave N
# of epic X" the preflight of epic-wave takes the tickets of row N of the plan table, the waves section of
# the spec (skills/epic-wave/step-1-preflight.md). A spec written by to-spec without that table leaves the
# wave command with nothing to run. The test checks the template's table, the rule that fills it, and
# that the row form is the one the preflight reads: the section name, row N, ticket numbers of two digits
# at least joined by a comma and a space. A spec is usually written before its tickets are cut, so skill
# to-tickets fills the table once it has written them: the test checks that sentence too.
# Run: bash harness/bin/tests/to-spec-waves.test.sh; exit code 0 means every check passed.
# SKILLS_DIR checks another copy of the skills folder.
set -u
SKILLS="${SKILLS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/skills}"
SPEC="$SKILLS/to-spec/SKILL.md"
PRE="$SKILLS/epic-wave/step-1-preflight.md"
CUT="$SKILLS/to-tickets/SKILL.md"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

for f in "$SPEC" "$PRE" "$CUT"; do
    [ -f "$f" ] || { bad "not found: $f"; echo "passed $pass, failed $fail"; exit 1; }
done

# flat FILE: the text on one line, carriage returns and line breaks as single spaces, so a phrase
# wrapped across lines still matches.
flat() { tr '\r\n' '  ' <"$1" | tr -s ' '; }
SPEC_FLAT="$(flat "$SPEC")"
PRE_FLAT="$(flat "$PRE")"
in_spec() { case "$SPEC_FLAT" in *"$1"*) return 0 ;; esac; return 1; }
in_pre()  { case "$PRE_FLAT" in *"$1"*) return 0 ;; esac; return 1; }

# A ticket list as the preflight reads it: numbers of two digits at least, joined by a comma and a space.
LIST='^[0-9]{2,}(, [0-9]{2,})*$'
# A table row: | <wave number> | <tickets> | <why> |, cells padded by spaces.
ROW='^\| *([0-9]+) *\| *([^|]*[^| ]) *\| *[^|]*[^| ] *\|$'
# row_tickets LINE: prints the tickets cell of a table row and succeeds when LINE is such a row whose
# tickets cell is a ticket list.
row_tickets() {
    [[ "$1" =~ $ROW ]] || return 1
    local cell="${BASH_REMATCH[2]}"
    [[ "$cell" =~ $LIST ]] || return 1
    printf '%s\n' "$cell"
}

# --- 0. The detector itself -----------------------------------------------------------------------
for line in '| 1 | 01, 02 | no shared file |' '| 12 | 105 | waits for 104 |' '|3|07, 08, 09|why|'; do
    row_tickets "$line" >/dev/null && ok "the row detector accepts: $line" || bad "the row detector rejects: $line"
done
for line in '| 1 | 01,02 | no space |' '| 1 | 1, 2 | one digit |' '| 1 | 01 02 | no comma |' '| one | 01 | wave is a word |' \
    '| 1 | 01, 02 |' '| Wave | Tickets | Why |'; do
    row_tickets "$line" >/dev/null && bad "the row detector accepts: $line" || ok "the row detector rejects: $line"
done

# --- 1. The template has the waves section with the table ----------------------------------------
TEMPLATE="$(tr -d '\r' <"$SPEC" | awk '/^<spec-template>$/ { s = 1; next } /^<\/spec-template>$/ { s = 0 } s')"
[ -n "$TEMPLATE" ] && ok "to-spec: the spec template is found" || bad "to-spec: no <spec-template> block"
WAVES="$(printf '%s\n' "$TEMPLATE" | awk '/^## / { s = ($0 == "## Waves") ; next } s')"
[ -n "$WAVES" ] && ok "to-spec: the template has the section ## Waves" || bad "to-spec: the template has no section ## Waves"
HEAD="$(printf '%s\n' "$WAVES" | grep -E '^\|' | head -n 1)"
[ "$HEAD" = '| Wave | Tickets | Why |' ] && ok "to-spec: the table header is | Wave | Tickets | Why |" \
    || bad "to-spec: the first table line of ## Waves is not | Wave | Tickets | Why |: [$HEAD]"
SEP="$(printf '%s\n' "$WAVES" | grep -E '^\|' | sed -n 2p)"
[[ "$SEP" =~ ^\|\ *-{3,}\ *\|\ *-{3,}\ *\|\ *-{3,}\ *\|$ ]] && ok "to-spec: the header is followed by the separator row" \
    || bad "to-spec: no separator row under the header: [$SEP]"
rows=0 multi=0 order=1 want=1
while IFS= read -r line; do
    case "$line" in '|'*) ;; *) continue ;; esac
    [ "$line" = "$HEAD" ] || [ "$line" = "$SEP" ] && continue
    cell="$(row_tickets "$line")" || { bad "to-spec: a row of the waves table is not | <wave> | <tickets joined by a comma and a space> | <why> |: [$line]"; continue; }
    rows=$((rows + 1))
    case "$cell" in *', '*) multi=$((multi + 1)) ;; esac
    [[ "$line" =~ $ROW ]] && [ "${BASH_REMATCH[1]}" -eq "$want" ] || order=0
    want=$((want + 1))
done <<<"$WAVES"
[ "$rows" -ge 2 ] && ok "to-spec: the template shows $rows example rows" || bad "to-spec: the template shows $rows example rows, want 2 at least"
[ "$multi" -ge 1 ] && ok "to-spec: an example row joins two tickets by a comma and a space" \
    || bad "to-spec: no example row with two tickets joined by a comma and a space"
[ "$order" -eq 1 ] && ok "to-spec: the example rows number the waves 1, 2, … in order" || bad "to-spec: the example waves are not numbered 1, 2, … in order"

# --- 2. The rule that fills the table ----------------------------------------------------------------
check() { # check DESCRIPTION PHRASE: the skill text carries PHRASE
    in_spec "$2" && ok "to-spec: $1" || bad "to-spec: $1 — missing: $2"
}
check "the tickets of a row are joined by a comma and a space" 'joined by a comma and a space (`05, 06`)'
check "tickets of one wave do not block each other" 'Tickets of one wave do not wait for each other: none names another in its `Blocked by:` line'
check "tickets of one wave share no file of their trail section" 'they share no file of their trail section'
check "waves follow the order of dependencies" 'The waves follow the order of dependencies'
check "with the tickets not cut yet, the section is published with the header and separator rows only" 'publish the section with the header and separator rows only'
check "with the tickets not cut yet, /worfy:to-tickets fills the table from the Blocked by: lines" '`/worfy:to-tickets` fills the table once it has written them, from their `Blocked by:` lines'
check "tickets that share files run one after the other" 'for "run wave N" the preflight runs tickets that share files one after the other'
check "the table is what /worfy:epic-wave reads for row N" '`/worfy:epic-wave` takes the tickets of row N of this table'
check "step 3 publishes the spec after step 4 fills the Waves section" 'fill its Waves section (step 4), then publish it'
check "the template's hint says to replace the example rows" 'replace the example rows'

# --- 2b. to-tickets fills the table ---------------------------------------------------------------
CUT_FLAT="$(flat "$CUT")"
cut() { # cut DESCRIPTION PHRASE: the text of to-tickets carries PHRASE
    case "$CUT_FLAT" in *"$2"*) ok "to-tickets: $1" ;; *) bad "to-tickets: $1 — missing: $2" ;; esac
}
cut "after the local files, it fills the ## Waves table of the spec" 'fill the `## Waves` table of the spec'
# The spec is where to-spec wrote it, under the tickets root (in Silent mode the Workflow folder outside the
# repository), not the profile field as written: `--field tickets.spec` prints a path relative to nothing.
SPEC_AT='`<tickets root>/<epic>/spec.md`'
cut "the spec is the one under the tickets root" "the spec, $SPEC_AT"
cut "bin/ticket root names the absolute tickets root, the Workflow folder in Silent mode" \
    '(`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints the absolute tickets root; in Silent mode the Workflow folder)'
case "$CUT_FLAT" in
    *'--field tickets.spec'*) bad "to-tickets: the spec path comes from --field tickets.spec, not from the tickets root" ;;
    *) ok "to-tickets: the spec path does not come from --field tickets.spec" ;;
esac
TRACKER="$SKILLS/../bin/TICKETS.md"
grep -qF -- "**Spec**: $SPEC_AT" "$TRACKER" && ok "TICKETS.md: the planning skills write the spec at $SPEC_AT" \
    || bad "TICKETS.md: the Spec line no longer says $SPEC_AT"
# The ticket files go to the same tickets root as the spec: in Silent mode a fixed
# .scratch/ path would put them into the repository, where the preflight of epic-wave and the app do not look.
ISSUES_AT='`<tickets root>/<epic>/issues/<NN>-<slug>.md`'
cut "the ticket files are written under the tickets root" "write one file per ticket under $ISSUES_AT"
case "$CUT_FLAT" in
    *'.scratch/<feature-slug>/issues/'*) bad "to-tickets: the ticket files still go to the fixed path .scratch/<feature-slug>/issues/" ;;
    *) ok "to-tickets: no fixed .scratch/<feature-slug>/issues/ path for the ticket files" ;;
esac
grep -qF -- "**Ticket of the map**: \`<tickets root>/<epic>/issues/NN-slug.md\`" "$TRACKER" \
    && ok "TICKETS.md: a ticket of the map lies at <tickets root>/<epic>/issues/NN-slug.md" \
    || bad "TICKETS.md: the Ticket of the map line no longer says <tickets root>/<epic>/issues/NN-slug.md"
cut "the table is filled from the tickets' Blocked by: lines" "from the tickets' \`Blocked by:\` lines"
cut "the row form is the one to-spec gives" 'ticket numbers joined by a comma and a space'
cut "a ticket's wave comes after the waves of all its blockers" "a ticket's wave comes after the waves of all its blockers"
cut "tickets of one wave do not block each other" 'tickets of one wave do not block each other'

# --- 3. The same form as the preflight of epic-wave reads ---------------------------------------
# The preflight takes row N of the plan table, the waves section of the spec.
READ='"run wave N of epic X" — the tickets of row N of the plan table (the waves section of `F tickets.spec`)'
in_pre "$READ" && ok "epic-wave: \"run wave N\" takes row N of the plan table, the waves section of the spec" \
    || bad "epic-wave: the preflight no longer says: $READ"
# The section the preflight names is the template's heading.
name="$(printf '%s\n' "$PRE_FLAT" | grep -oE 'row N of the plan table \(the [a-z]+ section of' | head -n 1 | awk '{ print $8 }')"
[ "$name" = waves ] && printf '%s\n' "$TEMPLATE" | grep -qx '## Waves' \
    && ok "both: the preflight reads the \"$name\" section, the template's heading is ## Waves" \
    || bad "both: the preflight names the [$name] section, the template has no matching ## heading"
# Ticket numbers: the preflight's own example of a ticket list fits the form of the template's rows.
example="$(printf '%s\n' "$PRE_FLAT" | grep -oE 'epic-wave tickets [0-9, ]+ of epic' | head -n 1 | sed -e 's/^epic-wave tickets //' -e 's/ of epic$//')"
[ -n "$example" ] && [[ "$example" =~ $LIST ]] && ok "both: the preflight's ticket list [$example] has the form of a template row" \
    || bad "both: the preflight's ticket list [$example] does not have the form ${LIST} of a template row"
in_pre 'joined by a comma and a space' && in_spec 'joined by a comma and a space' \
    && ok "both: ticket numbers are joined by a comma and a space" || bad "both: the texts do not both join ticket numbers by a comma and a space"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
