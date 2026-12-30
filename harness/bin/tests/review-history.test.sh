#!/usr/bin/env bash
# Tests of bin/review-history — the reader of a project's pull request reviews (fetch, estimate, probe, stats,
# clean). gh is a stand-in that answers from GraphQL fixtures (fixtures/review-history/: invented repositories,
# logins and texts) and records every call with the GH_TOKEN it saw; nothing reaches GitHub. Each case runs in a
# project of its own in a temporary HOME and Harness home.
# Covered: the filter (a Bot, a [bot] login, a service User and an agent's report from ignore.json, the author of the
# pull request — dropped; authors outside the team — context; a person's reply to a bot — kept); the window
# (older than 12 months and the 501st pull request are not read, a silent approval counts, --since reads only the
# new and keeps the history's counts and the cursor in meta.json); review threads, conversation comments and the comments of
# one thread past their first page are read on into raw/; the voice threshold (29 and 30); probe stops at
# the 30th substantive comment and writes no file; a plain approval of any length is not substantive and has a line of
# its own in the estimate; a rate limit is retried only after retry-after has passed and
# gives up after three retries with raw/ untouched, and never makes the page smaller; GitHub's failures a retry may
# get past (worfy-human-review 14): HTTP 504, a GraphQL timeout and an answer cut short halve the page of pull
# requests from the same cursor, keep the smaller page, lose and repeat no pull request, and at the smallest page
# give up after three retries naming the page size and the cursor; HTTP 502, bare or with GitHub's GraphQL timeout
# error, and the owner's answer (headers, no body, "unexpected end of JSON input") halve the page too; HTTP 503 retries
# the same page after a pause of 1×, then 2× the wait; HTTP 400 is not retried; a rate limit keeps a count of its own,
# at most 3 for a page across its sizes; a read-on request is retried too; the global gh account
# is never switched; clean removes raw/ and nothing else; upgrade puts the template's read-only step 1 and the line of
# step 3 into an installed skill built before them, keeps the file before in previous/, and changes no rule; put writes
# every name of its closed list and refuses any other, `..`, an absolute path and a symbolic link with nothing on the disk;
# install puts the draft of raw/ in place and keeps the files before; a text or a file that is not JSON is told by its line and column, none of it repeated; stats names no login; profiles/README.md names the folder.
# Run: bash harness/bin/tests/review-history.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="${BIN_DIR:-$(cd "$HERE/.." && pwd)}"
RH="$BIN/review-history"
FIX="$HERE/fixtures/review-history"
T="$(mktemp -d)"; T="$(cd "$T" && pwd -P)"
trap 'rm -rf "$T"' EXIT
. "$HERE/real-home.sh"
home_before="$(real_home_snapshot "$HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
unset GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN GH_HOST CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN REVIEW_HISTORY_GH
export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-t}" GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-t@t}"
export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-t}" GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-t@t}"
export REVIEW_HISTORY_NOW="2026-06-01T00:00:00Z"

# --- the gh stand-in -------------------------------------------------------------------------------------------
# One line per call into $GH_LOG: the call number, the GraphQL operation, the cursor, the GH_TOKEN it saw and its
# first two arguments. Answers like `gh api --include`: headers, a blank line, the body of the fixture file
# $GH_FIX/<page|reviews-N|…>-<cursor>.json. $RL_CALLS (",2,3,") — the call numbers answered with a rate limit
# (HTTP 403, retry-after 1; with $RL_KIND "secondary" no retry-after and the primary window far from spent, with
# "primary" no retry-after and that window spent), and with it or $ERR_CALLS set the time of each call in ms goes to $GH_TIMES; $DENY — a GraphQL
# NOT_FOUND, as for a repository the token cannot see. $ERR_CALLS (",1:504,2:trunc,") — a failure of GitHub's side for
# those call numbers: 504, 502 and 503 (the status line, no body, "gh: HTTP 50x" on stderr), 502timeout (HTTP 502 with
# GitHub's GraphQL timeout error in the body), trunc (an answer cut short, "unexpected end of JSON input"), cutquiet
# (the same, gh saying nothing), emptycut (the headers, no body, "unexpected end of JSON input": what gh printed in the
# owner's report), 400html (HTTP 400 with an HTML page), gqltimeout (GitHub's GraphQL "Something went wrong … timeout" error); $ERR_FROM
# ("2:504") — that failure for every call from that number on. A fixture folder with nodes.json is one list of pull
# requests: the stand-in pages it by the page size asked for ($GH_SERVE, serve-page.cjs).
STUBS="$T/stubs"; mkdir -p "$STUBS"
cat >"$STUBS/gh" <<'EOF'
#!/usr/bin/env bash
n=$(( $(cat "$GH_COUNT" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$GH_COUNT"
op=none cursor=1 number="" id="" first=""
for a in "$@"; do
    case "$a" in
        query=*) [[ "$a" =~ ^query=query\ ([A-Za-z]+) ]] && op="${BASH_REMATCH[1]}" ;;
        endCursor=*) cursor="${a#endCursor=}" ;;
        number=*) number="${a#number=}" ;;
        id=*) id="${a#id=}" ;;
        first=*) first="${a#first=}" ;;
    esac
done
echo "call=$n op=$op cursor=$cursor token=${GH_TOKEN:-unset} args=${1:-} ${2:-} first=$first" >>"$GH_LOG"
[ -z "${RL_CALLS:-}${ERR_CALLS:-}" ] || node -e 'process.stdout.write(Date.now() + "\n")' >>"$GH_TIMES"
case ",${RL_CALLS:-}," in *",$n,"*)
    case "${RL_KIND:-}" in
        # A secondary rate limit as GitHub may send it: no retry-after, the primary window far from spent, its reset
        # 50 minutes away.
        secondary) printf 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 4990\r\nX-Ratelimit-Reset: %s\r\n\r\n{"message":"You have exceeded a secondary rate limit."}\n' "$(( $(date +%s) + 3000 ))" ;;
        # The primary window spent: no retry-after, its reset 2 s away.
        primary) printf 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: %s\r\n\r\n{"message":"API rate limit exceeded."}\n' "$(( $(date +%s) + 2 ))" ;;
        *) printf 'HTTP/2.0 403 Forbidden\r\nRetry-After: 1\r\nX-Ratelimit-Remaining: 0\r\n\r\n{"message":"You have exceeded a secondary rate limit."}\n' ;;
    esac
    echo "gh: You have exceeded a secondary rate limit. (HTTP 403)" >&2; exit 1 ;;
esac
err=""
case ",${ERR_CALLS:-}," in *",$n:"*) err="${ERR_CALLS#*",$n:"}"; err="${err%%,*}" ;; esac
[ -n "${ERR_FROM:-}" ] && [ "$n" -ge "${ERR_FROM%%:*}" ] && err="${ERR_FROM#*:}"
case "$err" in
    "") ;;
    504|502|503) printf 'HTTP/2.0 %s Bad Gateway\r\nContent-Length: 0\r\n\r\n' "$err"; echo "gh: HTTP $err" >&2; exit 1 ;;
    502timeout) printf 'HTTP/2.0 502 Bad Gateway\r\nContent-Type: application/json\r\n\r\n{"data":null,"errors":[{"message":"Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug."}]}\n'
        echo "gh: Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug. (HTTP 502)" >&2; exit 1 ;;
    emptycut) printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n'; echo "unexpected end of JSON input" >&2; exit 1 ;;
    400html) printf 'HTTP/1.1 400 Bad Request\r\nContent-Type: text/html\r\n\r\n<html><body>Bad request</body></html>\n'; echo "gh: HTTP 400" >&2; exit 1 ;;
    trunc) printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"data":{"repository":{"pullRequests":{"pageInfo":{"hasNex'; echo "unexpected end of JSON input" >&2; exit 1 ;;
    cutquiet) printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"data":{"repository":{"pullRequest":{"rev'; exit 1 ;;
    gqltimeout) printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"data":null,"errors":[{"message":"Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug."}]}\n'
        echo "gh: Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug." >&2; exit 1 ;;
    *) echo "stand-in: unknown failure $err" >&2; exit 1 ;;
esac
if [ -n "${DENY:-}" ]; then
    printf 'HTTP/2.0 200 OK\r\n\r\n{"data":{"repository":null},"errors":[{"type":"NOT_FOUND","message":"Could not resolve to a Repository with the name acme/x."}]}\n'
    echo "GraphQL: Could not resolve to a Repository with the name acme/x. (repository)" >&2; exit 1
fi
case "$op" in
    ReviewHistoryPage) f="page-$cursor.json" ;;
    ReviewHistoryReviews) f="reviews-$number-$cursor.json" ;;
    ReviewHistoryThreads) f="threads-$number-$cursor.json" ;;
    ReviewHistoryComments) f="comments-$number-$cursor.json" ;;
    ReviewHistoryThreadComments) f="thread-$id-$cursor.json" ;;
    *) echo "stand-in: not a review-history query: $*" >&2; exit 1 ;;
esac
if [ "$op" = ReviewHistoryPage ] && [ -f "$GH_FIX/nodes.json" ]; then
    list="$GH_FIX/nodes.json"; command -v cygpath >/dev/null 2>&1 && list="$(cygpath -m "$list")"
    body="$(node "$GH_SERVE" "$list" "$cursor" "$first")" || exit 1
    printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n%s\n' "$body"; exit 0
fi
[ -f "$GH_FIX/$f" ] || { echo "stand-in: no fixture $f" >&2; exit 1; }
printf 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\nX-Ratelimit-Remaining: 4990\r\n\r\n'
cat "$GH_FIX/$f"
EOF
chmod +x "$STUBS/gh"
export PATH="$STUBS:$PATH"
# On Windows node runs the stub through a node stand-in named by $REVIEW_HISTORY_GH; the guard stops the test
# before anything runs if any gh it can start is not the stub. It sets GH_TOKEN to a fixed invalid value.
. "$HERE/gh-stand-in.sh"
# In node's spelling: the calls of section 8c turn off the conversion of arguments in Git for Windows, this path included.
RH="$(node_path "$RH")"
if on_windows; then node_stand_in "$STUBS/gh" "$STUBS/gh.mjs"; export REVIEW_HISTORY_GH="$STUBS/gh.mjs"; fi
gh_guard REVIEW_HISTORY_GH "$STUBS/gh" "$STUBS/gh.mjs"
TOKEN="$GH_TOKEN"

# --- the machine: HOME, HARNESS_HOME, one project per case ---------------------------------------------------------
H="$T/home" HH="$T/hh"
mkdir -p "$H" "$HH/gate" "$HH/projects"
TN="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
entries=""
project() { # project <name> <origin url or "">
    git init -q -b main "$T/r/$1"
    echo x >"$T/r/$1/README.md"; git -C "$T/r/$1" add -A; git -C "$T/r/$1" commit -q -m init
    [ -z "$2" ] || git -C "$T/r/$1" remote add origin "$2"
    mkdir -p "$HH/projects/$1" && printf '{"schema":2,"name":"%s","mode":"full"}\n' "$1" >"$HH/projects/$1/profile.json"
    entries="$entries${entries:+,}{\"key\":\"$1\",\"match\":\"$TN/r/$1\",\"profile\":\"$1\"}"
}
for p in filt readon v29 v30 chars cap since probe probe2 rl rlmid rlsec rlpri deny nogh clean upg upgnone upgbad put putlink inst trbase tr504 trtrunc trshrink trfloor tr502 tr502b tr503 trempty tr400 trrl trrlpage trrlmix tron busy; do project "$p" "git@github.com:acme/$p.git"; done
project local "$T/elsewhere.git"
printf '{"repos":[%s]}\n' "$entries" >"$HH/gate/config.json"
state() { echo "$HH/projects/$1/state/human-review"; }

# rh <project> <fixture dir> <args…>: review-history from the project's checkout; stdout to $T/out, stderr to
# $T/err, the calls to $T/gh-<project>.log; returns the exit code.
rh() {
    local p="$1" fx="$2"; shift 2
    (cd "$T/r/$p" && env HOME="$H" HARNESS_HOME="$HH" GH_FIX="$fx" GH_LOG="$T/gh-$p.log" GH_COUNT="$T/count-$p" GH_TIMES="$T/times-$p" node "$RH" "$@") >"$T/out" 2>"$T/err"
}
calls() { [ -f "$T/gh-$1.log" ] && wc -l <"$T/gh-$1.log" | tr -d ' ' || echo 0; }
raw_has() { grep -qF -- "$2" "$(state "$1")/raw/prs.jsonl"; }
jfield() { node -e 'let v=JSON.parse(require("fs").readFileSync(0,"utf8")); for (const k of process.argv[1].split(".")) v=v?.[k]; process.stdout.write(typeof v==="object"?JSON.stringify(v):String(v))' "$1"; }
make() { node "$FIX/make-pages.cjs" "$@"; }
export GH_SERVE="$(node_path "$FIX/serve-page.cjs")"
# The pause before a retry after a failure of GitHub's side, in seconds: none in the tests, except where one is timed.
export REVIEW_HISTORY_RETRY_WAIT=0

# --- 1. fetch: the filter -------------------------------------------------------------------------------------------
mkdir -p "$(state filt)" && cp "$FIX/filter/ignore.json" "$(state filt)/ignore.json"
rh filt "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 0 ] && [ -f "$(state filt)/raw/prs.jsonl" ] && ok "fetch: exit 0, raw/prs.jsonl written" || bad "fetch: exit $rc $(cat "$T/err")"
for kind in "BOT-REVIEW-TEXT|a review of a Bot with a [bot] login" "BOT-THREAD-TEXT|a line comment of a [bot] login" \
    "BOT-TYPENAME-TEXT|a comment of an author typed Bot without [bot] in the login" "SERVICE-ACCOUNT-TEXT|a service User listed in ignore.json" \
    "AGENT-REPORT-TEXT|an agent's report that starts with a prefix of ignore.json" "AUTHOR-SELF-TEXT|the PR author's review of their own PR" \
    "AUTHOR-REPLY-TEXT|the PR author's reply in a thread of their own PR" "BOT-ONLY-PR-TEXT|a PR only a bot reviewed" \
    "OLD-WINDOW-TEXT|a PR updated more than 12 months ago"; do
    raw_has filt "${kind%%|*}" && bad "fetch drops ${kind#*|}: found in raw/" || ok "fetch drops ${kind#*|}"
done
for kind in "TEAM-APPROVE-TEXT|a team member's review" "TEAM-REPLY-TO-BOT|a team member's reply to a bot" "TEAM-NIT-TEXT|a team line comment" \
    "TEAM-CONVERSATION-TEXT|a team conversation comment" "OVERFLOW-REVIEW-TEXT|a review past the first 30, read by a request of its own"; do
    raw_has filt "${kind%%|*}" && ok "fetch keeps ${kind#*|}" || bad "fetch keeps ${kind#*|}: missing in raw/"
done
roles="$(node -e '
const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map(JSON.parse)
const all = lines.flatMap((p) => [...p.reviews, ...p.comments, ...p.threads.flatMap((t) => t.comments)])
const r = (m) => all.find((x) => x.body.includes(m))?.role
process.stdout.write([r("EXTERNAL-CONTEXT-TEXT"), r("NONE-CONTEXT-TEXT"), r("TEAM-NIT-TEXT"), lines.map((p) => p.number).join(",")].join(" "))
' "$(node_path "$(state filt)/raw/prs.jsonl")")"
[ "$roles" = "context context team 41,40,37" ] && ok "fetch: CONTRIBUTOR and NONE kept as context, the team as team; PRs 41, 40 (approved without comments), 37" \
    || bad "fetch roles and PRs: $roles"
grep -q "op=ReviewHistoryReviews cursor=r2" "$T/gh-filt.log" && ok "fetch: a PR with more than 30 reviews is read on by a request of its own" || bad "overflow request: $(cat "$T/gh-filt.log")"
# A pull request whose review threads, conversation comments and comments of one thread each run past their first
# page: the text of every second page reaches raw/.
rh readon "$FIX/read-on" fetch; rc=$?
[ "$rc" -eq 0 ] && raw_has readon "FIRST-PAGE-THREAD-TEXT" && raw_has readon "FIRST-PAGE-COMMENT-TEXT" \
    && ok "fetch read-on: exit 0, the first pages are in raw/" || bad "fetch read-on: exit $rc $(cat "$T/err")"
for kind in "SECOND-PAGE-THREAD-TEXT|ReviewHistoryThreads cursor=t2|a review thread on the second page of threads" \
    "SECOND-PAGE-COMMENT-TEXT|ReviewHistoryComments cursor=k2|a conversation comment on the second page of comments" \
    "SECOND-PAGE-THREAD-REPLY-TEXT|ReviewHistoryThreadComments cursor=c2|a reply on the second page of a thread's comments"; do
    text="${kind%%|*}" rest="${kind#*|}"
    raw_has readon "$text" && grep -q "op=${rest%%|*}" "$T/gh-readon.log" && ok "fetch reads on ${rest#*|}" \
        || bad "fetch reads on ${rest#*|}: missing in raw/ or not requested $(cat "$T/gh-readon.log")"
done
[ "$(grep -c "op=ReviewHistoryPage" "$T/gh-filt.log")" = 1 ] && ok "fetch: a PR older than the window ends the walk, the next page is not requested" \
    || bad "window end: $(cat "$T/gh-filt.log")"
rh filt "$FIX/filter" estimate --json; rc=$?
est="$(cat "$T/out")"
d="$(jfield dropped <<<"$est")"
[ "$rc" -eq 0 ] && [ "$d" = '{"bot":3,"ignored_login":1,"ignored_prefix":1,"pr_author":2}' ] \
    && ok "estimate names each dropped kind: bots 3, ignored login 1, ignored prefix 1, PR author 2" || bad "estimate dropped: exit $rc $d $(cat "$T/err")"
[ "$(jfield pull_requests <<<"$est")" = 3 ] && [ "$(jfield reviews.APPROVED <<<"$est")" = 2 ] && [ "$(jfield context <<<"$est")" = 2 ] && [ "$(jfield reviewers <<<"$est")" = 3 ] \
    && ok "estimate: 3 PRs, 2 approvals (one without comments), 2 context texts, 3 reviewers" || bad "estimate counts: $est"
rh filt "$FIX/filter" estimate --passes 3; rc=$?
out="$(cat "$T/out")"
[ "$rc" -eq 0 ] && grep -q "^pull requests: 3 " "$T/out" && grep -q "^comments of the team: .* line comments 3" "$T/out" && grep -q "^substantive comments of the team: " "$T/out" \
    && grep -q "^reviewers of the team: 3" "$T/out" && grep -q "^characters: " "$T/out" && grep -q "^tokens: ~[0-9 ]* (estimate: .*× 3 passes)" "$T/out" && grep -q "^voice: no (" "$T/out" \
    && ok "estimate prints PRs, comments by kind, substantive, reviewers, characters, the token estimate and voice" || bad "estimate text: exit $rc $out"
[ -f "$(state filt)/meta.json" ] && [ "$(jfield window.months <"$(state filt)/meta.json")" = 12 ] && [ "$(jfield repositories.0.last_pr.number <"$(state filt)/meta.json")" = 41 ] \
    && ok "meta.json: the window and the newest PR read" || bad "meta.json: $(cat "$(state filt)/meta.json" 2>/dev/null)"

# --- 2. the voice threshold -----------------------------------------------------------------------------------------
make "$T/fx-v29" voice 29 && make "$T/fx-v30" voice 30
rh v29 "$T/fx-v29" fetch; rc=$?
[ "$rc" -eq 0 ] && grep -qx "voice: no (29 of 30)" "$T/out" && ok "29 substantive comments (two approvals with a remark counted; LGTM, +1, emoji, a quote, long plain approvals not): voice: no (29 of 30), exit 0" || bad "voice 29: exit $rc $(cat "$T/out") $(cat "$T/err")"
# worfy-human-review 13: a plain approval ("LGTM, thanks for the fix! Looks good to me.") is no substantive comment
# however long, and the estimate counts the plain approvals on a line of their own.
grep -qx "plain approvals of the team (LGTM, thanks, +1, an emoji; not substantive): 6" "$T/out" \
    && ok "estimate: the plain approvals on a line of their own, 6" || bad "plain approvals line: $(cat "$T/out")"
rh v29 "$T/fx-v29" estimate --json; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield plain_approvals <"$T/out")" = 6 ] && [ "$(jfield substantive <"$T/out")" = 29 ] \
    && ok "estimate --json: plain_approvals 6, substantive 29" || bad "estimate --json plain approvals: exit $rc $(cat "$T/out")"
# An approval with a remark ("LGTM, but rename retryLimit…", "Thanks! One thing: …") stays substantive: the 29 above
# count both, and a plain approval is only a text with nothing but approval words.
grep -q "LGTM, but rename" "$(state v29)/raw/prs.jsonl" && grep -q "Thanks! One thing" "$(state v29)/raw/prs.jsonl" \
    && ok "fetch keeps the two approvals with a remark in raw/" || bad "approvals with a remark missing in raw/"
# Each text in raw/ carries `substantive`, the count's own test (audit n, finding 4): the hold-out of
# human-review-setup picks by it and reads no text, so a long plain approval never makes a pull request held out.
flags="$(node -e '
const pr = JSON.parse(require("fs").readFileSync(0, "utf8").trim().split("\n")[0])
const of = (start) => pr.comments.find((c) => c.body.startsWith(start))?.substantive
process.stdout.write([of("LGTM, thanks for the fix!"), of("Thanks a lot, looks great."), of("LGTM 👍"), of("Remark 1:"), of("LGTM, but rename"), of("```suggestion"), pr.reviews[0].substantive].join(" "))
' <"$(state v29)/raw/prs.jsonl")"
[ "$flags" = "false false false true true true false" ] \
    && ok "raw/ marks each text substantive or not: long plain approvals and an empty review body false, remarks and a suggestion true" || bad "substantive flags in raw/: [$flags]"
rh v30 "$T/fx-v30" estimate; rc=$?
[ "$rc" -eq 1 ] && grep -q "fetch first" "$T/err" && ok "estimate without raw/: exit 1, says to fetch first" || bad "estimate without raw: exit $rc $(cat "$T/err")"
rh v30 "$T/fx-v30" fetch && rh v30 "$T/fx-v30" estimate; rc=$?
[ "$rc" -eq 0 ] && grep -qx "voice: yes" "$T/out" && ok "30 substantive comments: voice: yes, exit 0" || bad "voice 30: exit $rc $(cat "$T/out")"
[ -f "$(state v29)/ignore.json" ] && [ "$(tr -d ' \n' <"$(state v29)/ignore.json")" = '{"logins":[],"body_prefixes":[]}' ] \
    && ok "fetch creates ignore.json with empty lists when it is missing" || bad "ignore.json: $(cat "$(state v29)/ignore.json" 2>/dev/null)"
make "$T/fx-chars" chars
rh chars "$T/fx-chars" fetch --passes 2 --json; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield estimate.characters.text <"$T/out")" = 80 ] && [ "$(jfield estimate.tokens.estimate <"$T/out")" = 60 ] \
    && ok "token estimate: 40 Cyrillic / 2 + 40 Latin / 4 = 30, times 2 passes = 60" || bad "tokens: exit $rc $(cat "$T/out")"

# --- 3. the window: 500 PRs at most, --since ------------------------------------------------------------------------
make "$T/fx-cap" cap 501
rh cap "$T/fx-cap" fetch --json; rc=$?
n="$(grep -c . "$(state cap)/raw/prs.jsonl" 2>/dev/null)"
[ "$rc" -eq 0 ] && [ "$n" = 500 ] && ! grep -q '"number":1,' "$(state cap)/raw/prs.jsonl" && [ "$(calls cap)" = 5 ] \
    && ok "501 reviewed PRs: 500 kept, the 501st not read, its page not requested (5 requests)" || bad "cap: exit $rc, $n lines, $(calls cap) calls $(cat "$T/err")"
make "$T/fx-since" since
rh since "$T/fx-since" fetch; rc=$?
[ "$rc" -eq 0 ] && grep -q "^pull requests: 4 " "$T/out" && [ "$(calls since)" = 2 ] && ok "fetch without --since reads the whole window (4 PRs, 2 pages)" || bad "no since: exit $rc $(cat "$T/out") calls $(calls since)"
cp "$(state since)/meta.json" "$T/meta-full.json"
rh since "$T/fx-since" fetch --since 2026-05-01; rc=$?
nums="$(node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map((l)=>JSON.parse(l).number).join(","))' "$(node_path "$(state since)/raw/prs.jsonl")")"
M="$(state since)/meta.json"
[ "$rc" -eq 0 ] && [ "$nums" = "3,2" ] && [ "$(calls since)" = 3 ] && [ "$(jfield update.window.since <"$M")" = "2026-05-01T00:00:00.000Z" ] && [ "$(jfield update.counts.pull_requests <"$M")" = 2 ] && [ "$(jfield raw <"$M")" = update ] \
    && ok "fetch --since 2026-05-01: only the PRs updated after it, one request, the slice recorded under update" || bad "since: exit $rc PRs $nums calls $(calls since) $(cat "$M") $(cat "$T/err")"
for k in counts voice window fetched_at; do
    [ "$(jfield "$k" <"$M")" = "$(jfield "$k" <"$T/meta-full.json")" ] && ok "fetch --since keeps the history's $k in meta.json" || bad "fetch --since overwrote $k: $(jfield "$k" <"$M")"
done
rh since "$T/fx-since" estimate --json; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield pull_requests <"$T/out")" = 2 ] && [ "$(jfield window.since <"$T/out")" = "2026-05-01T00:00:00.000Z" ] \
    && ok "estimate after fetch --since: the slice in raw/ with its own window" || bad "estimate after since: exit $rc $(cat "$T/out")"
rh since "$T/fx-since" fetch --since 2026-05-25; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield update.counts.pull_requests <"$M")" = 0 ] && [ "$(jfield repositories.0.last_pr.number <"$M")" = 3 ] && [ "$(jfield repositories.0.last_pr.updated_at <"$M")" = "2026-05-20T00:00:00Z" ] \
    && [ "$(jfield counts.pull_requests <"$M")" = 4 ] && ok "fetch --since with nothing new: the cursor last_pr stays at PR 3, the history's counts stay" || bad "empty since: exit $rc $(cat "$M")"

# --- 4. probe: stops at the 30th, writes nothing ------------------------------------------------------------------------
make "$T/fx-probe" pages 20 3 1
tree() { node -e '
const fs = require("fs"), path = require("path"); const out = []
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  const p = path.join(d, e.name); const st = fs.statSync(p)
  out.push(`${path.relative(process.argv[1], p)} ${e.isDirectory() ? "dir" : st.size + " " + st.mtimeMs}`); if (e.isDirectory()) walk(p) } }
walk(process.argv[1]); process.stdout.write(out.join("\n"))' "$(node_path "$HH")"; }
before="$(tree)"
rh probe "$T/fx-probe" probe; rc=$?
after="$(tree)"
[ "$rc" -eq 0 ] && grep -qx "voice: yes" "$T/out" && ok "probe: 40 substantive comments in the window -> voice: yes, exit 0" || bad "probe yes: exit $rc $(cat "$T/out") $(cat "$T/err")"
[ "$(calls probe)" = 2 ] && ok "probe stops at the 30th substantive comment: page 2 read, page 3 not requested" || bad "probe requests: $(calls probe) $(cat "$T/gh-probe.log")"
[ "$before" = "$after" ] && [ ! -e "$(state probe)" ] && ok "probe writes no file: the Harness home tree is the same before and after" || bad "probe wrote: $(diff <(echo "$before") <(echo "$after") | head -5)"
[ -z "$(git -C "$T/r/probe" status --porcelain)" ] && ok "probe writes nothing into the repository" || bad "probe repo: $(git -C "$T/r/probe" status --porcelain)"
make "$T/fx-probe2" pages 5 1 1
rh probe2 "$T/fx-probe2" probe --json; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield line <"$T/out")" = "voice: no (5 of 30)" ] && [ "$(jfield voice <"$T/out")" = no ] && [ "$(calls probe2)" = 1 ] && [ ! -e "$(state probe2)" ] \
    && ok "probe: 5 substantive comments to the end of the window -> voice: no (5 of 30), exit 0, nothing written" || bad "probe no: exit $rc $(cat "$T/out")"
rh local "$FIX/filter" probe; rc=$?
[ "$rc" -eq 3 ] && [ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && grep -q "no origin on GitHub" "$T/err" && [ "$(calls local)" = 0 ] \
    && ok "probe: origin not on GitHub -> exit 3, one line of reason, no gh" || bad "probe no origin: exit $rc $(cat "$T/err")"
# origin by a name of the ssh config (lib/github-remote.cjs; its forms are in ticket-mark.test.sh)
printf 'console.log(process.argv[4] === "github.com-work" ? "hostname github.com" : "hostname git.example.test")\n' >"$T/ssh.cjs"
export GITHUB_REMOTE_SSH="$(node_path "$T/ssh.cjs")"
git -C "$T/r/local" remote set-url origin git@github.com-work:acme/local.git
rh local "$FIX/filter" probe; rc=$?
[ "$(calls local)" != 0 ] && ! grep -q "no origin on GitHub" "$T/err" && ok "probe: origin by a name of the ssh config -> GitHub is read" || bad "probe ssh name: exit $rc $(cat "$T/err")"
git -C "$T/r/local" remote set-url origin git@elsewhere:acme/local.git
rh local "$FIX/filter" probe; rc=$?
[ "$rc" -eq 3 ] && grep -q "no origin on GitHub" "$T/err" && ok "probe: a name of the ssh config for another host -> exit 3" || bad "probe ssh other: exit $rc $(cat "$T/err")"
unset GITHUB_REMOTE_SSH
(cd "$T/r/nogh" && env HOME="$H" HARNESS_HOME="$HH" REVIEW_HISTORY_GH="$T/no-such-gh" node "$RH" probe) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" -eq 3 ] && [ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && grep -q "gh not found" "$T/err" && ok "probe: no gh -> exit 3, one line of reason" || bad "probe no gh: exit $rc $(cat "$T/err")"
DENY=1 rh deny "$FIX/filter" probe; rc=$?
[ "$rc" -eq 3 ] && [ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && grep -q "no access to acme/deny" "$T/err" && ok "probe: no access to the repository -> exit 3, one line of reason" || bad "probe deny: exit $rc $(cat "$T/err")"

# --- 5. the rate limit ------------------------------------------------------------------------------------------------
RL_CALLS=",1,2," rh rl "$FIX/filter" fetch; rc=$?
# The gaps between the starts of calls 1, 2 and 3 as the stand-in saw them: each retry comes after retry-after (1 s).
gaps="$(node -e 'const t = require("fs").readFileSync(0, "utf8").trim().split("\n").map(Number); process.stdout.write(t.slice(1, 3).map((v, i) => v - t[i]).join(" "))' <"$T/times-rl")"
[ "$rc" -eq 0 ] && grep -q "retry-after 1 s); waiting 1 s, retry 1 of 3" "$T/err" && grep -q "retry 2 of 3" "$T/err" && raw_has rl TEAM-NIT-TEXT \
    && ok "rate limit twice: says it waits retry-after (1 s) before each retry, then reads the page" || bad "rate limit retry: exit $rc $(cat "$T/err")"
[ "$(wc -w <<<"$gaps" | tr -d ' ')" = 2 ] && [ "${gaps% *}" -ge 1000 ] && [ "${gaps#* }" -ge 1000 ] \
    && ok "rate limit twice: each retry starts at least 1000 ms after the limited call (gaps $gaps ms)" || bad "rate limit wait: gaps [$gaps] ms"
cp "$(state rl)/raw/prs.jsonl" "$T/rl-before"
: >"$T/gh-rl.log"; rm -f "$T/count-rl"
RL_CALLS=",1,2,3,4,5," rh rl "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 1 ] && [ "$(calls rl)" = 4 ] && grep -q "still limited after 3 retries" "$T/err" && cmp -s "$T/rl-before" "$(state rl)/raw/prs.jsonl" && [ ! -e "$(state rl)/.raw-next" ] \
    && ok "rate limit four times: exit 1 with the reason after 3 retries, the earlier raw/ untouched, no unfinished copy" || bad "rate limit give up: exit $rc calls $(calls rl) $(cat "$T/err")"
make "$T/fx-rlmid" cap 150
RL_CALLS=",2,3,4,5," rh rlmid "$T/fx-rlmid" fetch; rc=$?
[ "$rc" -eq 1 ] && [ ! -e "$(state rlmid)/raw" ] && [ ! -e "$(state rlmid)/.raw-next" ] && ok "a rate limit on the second page: no half-written raw/ is left" || bad "rate limit mid: exit $rc $(ls -a "$(state rlmid)" 2>&1)"
# A secondary rate limit without retry-after while the primary window is far from spent (audit n, finding 8): the
# wait is 60 s, never the primary window's reset 50 minutes away. The run is stopped once it names its wait.
(cd "$T/r/rlsec" && env HOME="$H" HARNESS_HOME="$HH" GH_FIX="$FIX/filter" GH_LOG="$T/gh-rlsec.log" GH_COUNT="$T/count-rlsec" GH_TIMES="$T/times-rlsec" RL_CALLS=",1," RL_KIND=secondary \
    node -e '
const { spawn } = require("child_process")
const c = spawn(process.execPath, [process.argv[1], "fetch"], { stdio: ["ignore", "ignore", "pipe"] })
let err = ""
const stop = () => { clearTimeout(timer); c.kill() }
const timer = setTimeout(stop, 30000)
c.stderr.on("data", (d) => { err += d; if (/waiting \d+ s/.test(err)) stop() })
c.on("close", () => process.stderr.write(err))
' "$RH") >"$T/out" 2>"$T/err"
grep -q "secondary rate limit.*waiting 60 s, retry 1 of 3" "$T/err" \
    && ok "a secondary rate limit without retry-after, the primary window not spent: waits 60 s, not until its reset" || bad "secondary rate limit wait: $(cat "$T/err")"
# The primary window spent, no retry-after: the wait is until its reset, then the page is read.
RL_CALLS=",1," RL_KIND=primary rh rlpri "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 0 ] && grep -Eq "x-ratelimit-reset in [1-3] s\); waiting [1-3] s, retry 1 of 3" "$T/err" && raw_has rlpri TEAM-NIT-TEXT \
    && ok "the primary window spent: waits until x-ratelimit-reset, then reads the page" || bad "primary rate limit wait: exit $rc $(cat "$T/err")"

# --- 5a. failures of GitHub's side: retries and the page size (worfy-human-review 14) -----------------------------------
# 230 reviewed pull requests as one list: the stand-in pages it by the page size asked for, so a smaller page reads on
# from the same cursor the way GitHub does. trbase reads it without a failure: the raw/ every other case must equal.
make "$T/fx-dyn" nodes 230
pages_of() { grep "op=ReviewHistoryPage" "$T/gh-$1.log" | sed -E 's/.* cursor=([^ ]*) .* first=([0-9]*)$/\1:\2/' | tr '\n' ' '; }
# same_raw <project> [<base project>]: its raw/prs.jsonl holds what the base's holds (trbase by default), line for line,
# apart from the repository name each project reads under.
same_raw() {
    node -e 'const fs = require("fs"), read = (f) => fs.readFileSync(f, "utf8").replace(/"repo":"acme\/[a-z0-9]+"/g, "\"repo\":\"acme/x\"")
process.exit(read(process.argv[1]) === read(process.argv[2]) ? 0 : 1)' "$(node_path "$(state "${2:-trbase}")/raw/prs.jsonl")" "$(node_path "$(state "$1")/raw/prs.jsonl")" 2>/dev/null
}
rh trbase "$T/fx-dyn" fetch; rc=$?
uniq_n="$(node -e 'const n = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => JSON.parse(l).number); process.stdout.write(n.length + " " + new Set(n).size)' "$(node_path "$(state trbase)/raw/prs.jsonl")")"
[ "$rc" -eq 0 ] && [ "$uniq_n" = "230 230" ] && [ "$(pages_of trbase)" = "1:100 c100:100 c200:100 " ] \
    && ok "pages of 100 by default: 230 pull requests in 3 requests, each once" || bad "base: exit $rc [$uniq_n] [$(pages_of trbase)] $(cat "$T/err")"

REVIEW_HISTORY_RETRY_WAIT=1 ERR_CALLS=",1:504," rh tr504 "$T/fx-dyn" fetch; rc=$?
gap="$(node -e 'const t = require("fs").readFileSync(0, "utf8").trim().split("\n").map(Number); process.stdout.write(String(t[1] - t[0]))' <"$T/times-tr504")"
[ "$rc" -eq 0 ] && grep -q "^review-history: HTTP 504 on a page of 100 PRs, retrying with 50 (acme/tr504, the first page)$" "$T/err" && same_raw tr504 \
    && [ "$(pages_of tr504)" = "1:100 1:50 c50:50 c100:50 c150:50 c200:50 " ] \
    && ok "HTTP 504, then success: says so, asks the same page with 50, keeps 50 to the end; raw/ the same as without the failure" || bad "504 then success: exit $rc [$(pages_of tr504)] $(cat "$T/err")"
[ "${gap:-0}" -ge 1000 ] && ok "HTTP 504: the smaller page is asked after the pause (${gap} ms with a pause of 1 s)" || bad "504 pause: ${gap:-none} ms"

ERR_CALLS=",1:trunc," rh trtrunc "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && grep -q "^review-history: an answer cut short (not JSON) on a page of 100 PRs, retrying with 50 " "$T/err" && same_raw trtrunc \
    && [ "$(pages_of trtrunc)" = "1:100 1:50 c50:50 c100:50 c150:50 c200:50 " ] \
    && ok "an answer cut short (unexpected end of JSON input), then success: the page of 50, raw/ the same" || bad "trunc then success: exit $rc [$(pages_of trtrunc)] $(cat "$T/err")"

ERR_CALLS=",2:504,3:gqltimeout,4:504," rh trshrink "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw trshrink \
    && [ "$(pages_of trshrink)" = "1:100 c100:100 c100:50 c100:25 c100:12 c112:12 c124:12 c136:12 c148:12 c160:12 c172:12 c184:12 c196:12 c208:12 c220:12 " ] \
    && grep -q "HTTP 504 on a page of 100 PRs, retrying with 50 (acme/trshrink, after cursor c100)" "$T/err" \
    && grep -q "a GraphQL timeout on a page of 50 PRs, retrying with 25 " "$T/err" && grep -q "HTTP 504 on a page of 25 PRs, retrying with 12 " "$T/err" \
    && ok "504, a GraphQL timeout, 504 on page 2: 100 -> 50 -> 25 -> 12 from the same cursor c100, 12 to the end, no PR lost or read twice" \
    || bad "shrink: exit $rc [$(pages_of trshrink)] $(cat "$T/err")"

ERR_FROM="2:504" rh trfloor "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 1 ] && [ "$(pages_of trfloor)" = "1:100 c100:100 c100:50 c100:25 c100:12 c100:10 c100:10 c100:10 c100:10 " ] \
    && grep -q "^review-history: gh api graphql failed for acme/trfloor: HTTP 504 on a page of 10 PRs (the smallest page), after cursor c100, still failing after 3 retries — gh: HTTP 504$" "$T/err" \
    && [ ! -e "$(state trfloor)/raw" ] && [ ! -e "$(state trfloor)/.raw-next" ] \
    && ok "HTTP 504 down to the smallest page of 10: 3 retries, then exit 1 naming the page size and the cursor; no raw/ left" || bad "floor: exit $rc [$(pages_of trfloor)] $(cat "$T/err")"

ERR_CALLS=",1:502," rh tr502 "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw tr502 && [ "$(pages_of tr502)" = "1:100 1:50 c50:50 c100:50 c150:50 c200:50 " ] \
    && grep -q "^review-history: HTTP 502 on a page of 100 PRs, retrying with 50 (acme/tr502, the first page)$" "$T/err" \
    && ok "a bare HTTP 502 on a page: the page of 50, like a 504; raw/ the same" || bad "502: exit $rc [$(pages_of tr502)] $(cat "$T/err")"
ERR_CALLS=",1:502timeout," rh tr502b "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw tr502b && [ "$(pages_of tr502b)" = "1:100 1:50 c50:50 c100:50 c150:50 c200:50 " ] \
    && grep -q "^review-history: a GraphQL timeout on a page of 100 PRs, retrying with 50 (acme/tr502b, the first page)$" "$T/err" \
    && ok "HTTP 502 with GitHub's GraphQL timeout error in the body: a timeout, the page of 50; raw/ the same" || bad "502 timeout body: exit $rc [$(pages_of tr502b)] $(cat "$T/err")"
REVIEW_HISTORY_RETRY_WAIT=1 ERR_CALLS=",1:503,2:503," rh tr503 "$T/fx-dyn" fetch; rc=$?
gaps="$(node -e 'const t = require("fs").readFileSync(0, "utf8").trim().split("\n").map(Number); process.stdout.write(t.slice(1, 3).map((v, i) => v - t[i]).join(" "))' <"$T/times-tr503")"
[ "$rc" -eq 0 ] && same_raw tr503 && [ "$(pages_of tr503)" = "1:100 1:100 1:100 c100:100 c200:100 " ] \
    && grep -q "^review-history: HTTP 503 on a page of 100 PRs, retry 1 of 3 in 1 s (acme/tr503, the first page)$" "$T/err" && grep -q "retry 2 of 3 in 2 s" "$T/err" \
    && ok "HTTP 503 twice: the same page of 100 again, not a smaller one; raw/ the same" || bad "503: exit $rc [$(pages_of tr503)] $(cat "$T/err")"
[ "$(wc -w <<<"$gaps" | tr -d ' ')" = 2 ] && [ "${gaps% *}" -ge 1000 ] && [ "${gaps#* }" -ge 2000 ] \
    && ok "HTTP 503 twice with a pause of 1 s: the retries wait 1 s, then 2 s (gaps $gaps ms)" || bad "503 pauses: gaps [$gaps] ms"
ERR_CALLS=",1:emptycut," rh trempty "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw trempty && [ "$(pages_of trempty)" = "1:100 1:50 c50:50 c100:50 c150:50 c200:50 " ] \
    && grep -q "^review-history: an answer cut short (not JSON) on a page of 100 PRs, retrying with 50 " "$T/err" \
    && ok "the owner's failure (headers, no body, gh: unexpected end of JSON input) on a page: the page of 50; raw/ the same" || bad "empty cut: exit $rc [$(pages_of trempty)] $(cat "$T/err")"
ERR_CALLS=",1:400html," rh tr400 "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 1 ] && [ "$(calls tr400)" = 1 ] && grep -q "^review-history: gh api graphql failed for acme/tr400 (exit 1): gh: HTTP 400$" "$T/err" \
    && ok "HTTP 400 with an HTML page: not retried, exit 1 with the reason" || bad "400: exit $rc calls $(calls tr400) $(cat "$T/err")"

RL_CALLS=",1," rh trrl "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw trrl && [ "$(pages_of trrl)" = "1:100 1:100 c100:100 c200:100 " ] && grep -q "GitHub rate limit — .*retry-after 1 s); waiting 1 s, retry 1 of 3" "$T/err" \
    && ok "a rate limit is waited out as before and keeps the page of 100" || bad "rate limit page: exit $rc [$(pages_of trrl)] $(cat "$T/err")"

RL_CALLS=",1,2,4,5," ERR_CALLS=",3:504," rh trrlpage "$T/fx-dyn" fetch; rc=$?
[ "$rc" -eq 1 ] && [ "$(calls trrlpage)" = 5 ] && grep -q "still limited after 3 retries" "$T/err" && grep -q "retry 3 of 3" "$T/err" \
    && ok "a rate limit is retried at most 3 times for a page, across its page sizes, as before" || bad "rate limit across sizes: exit $rc calls $(calls trrlpage) $(cat "$T/err")"
mkdir -p "$(state trrlmix)" && cp "$FIX/filter/ignore.json" "$(state trrlmix)/ignore.json"
ERR_CALLS=",2:502,3:502,4:502," RL_CALLS=",5," rh trrlmix "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw trrlmix filt && [ "$(calls trrlmix)" = 6 ] && grep -q "retry 3 of 3 in 0 s" "$T/err" && grep -q "waiting 1 s, retry 1 of 3" "$T/err" \
    && ok "three HTTP 502 then a rate limit on a read-on request: the rate limit has a count of its own, waited out, then read" || bad "502 then rate limit: exit $rc calls $(calls trrlmix) $(cat "$T/err")"
mkdir -p "$(state tron)" && cp "$FIX/filter/ignore.json" "$(state tron)/ignore.json"
ERR_CALLS=",2:502,3:cutquiet," rh tron "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 0 ] && same_raw tron filt && [ "$(grep -c "op=ReviewHistoryReviews cursor=r2" "$T/gh-tron.log")" = 3 ] \
    && grep -q "^review-history: HTTP 502 from GitHub for acme/tron, retry 1 of 3 in 0 s$" "$T/err" && grep -q "an answer cut short (not JSON) from GitHub for acme/tron, retry 2 of 3" "$T/err" \
    && ok "a read-on request (reviews past the first 30): HTTP 502 and an answer cut short (gh silent about it) are retried, raw/ as without them" || bad "read-on retry: exit $rc $(cat "$T/err") $(cat "$T/gh-tron.log")"
: >"$T/gh-tron.log"; rm -f "$T/count-tron"
ERR_FROM="2:504" rh tron "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 1 ] && [ "$(calls tron)" = 5 ] && grep -q "^review-history: gh api graphql failed for acme/tron: HTTP 504 after 3 retries — gh: HTTP 504$" "$T/err" \
    && ok "a read-on request failing four times: exit 1 after 3 retries with the reason" || bad "read-on give up: exit $rc calls $(calls tron) $(cat "$T/err")"

# --- 6. the gh account --------------------------------------------------------------------------------------------------
all="$(cat "$T"/gh-*.log)"
! grep -qv "token=$TOKEN " <<<"$all" && ok "every gh call saw the caller's GH_TOKEN" || bad "GH_TOKEN: $(grep -v "token=$TOKEN " <<<"$all" | head -3)"
! grep -q "args=auth" <<<"$all" && ! grep -qv "args=api graphql" <<<"$all" && ok "no gh auth switch: every call is gh api graphql" || bad "gh calls: $(grep -v "args=api graphql" <<<"$all" | head -3)"

# --- 7. stats ------------------------------------------------------------------------------------------------------------
rh filt "$FIX/filter" stats; rc=$?
st="$(cat "$T/out")"
[ "$rc" -eq 0 ] && [ "$(jfield reviewers.count <<<"$st")" = 3 ] && [ "$(jfield reviewers.shares.0.reviewer <<<"$st")" = "reviewer A" ] \
    && [ "$(jfield approved_without_comments.by_size.1-10.approved_without_comments <<<"$st")" = 1 ] && [ "$(jfield repeated_remarks.groups <<<"$st")" = 1 ] \
    && [ "$(jfield threads.outdated_after_comment.count <<<"$st")" = 2 ] && [ "$(jfield review_states.CHANGES_REQUESTED.count <<<"$st")" = 1 ] \
    && ok "stats: reviewers as shares of labels, approvals without comments by size, a remark repeated in two PRs, outdated threads, review states" || bad "stats: exit $rc $st"
! grep -qiE "mira-dev|tomas-k|jun-o|pat-author" <<<"$st" && ok "stats names no login" || bad "stats names a login"

# --- 8. clean ------------------------------------------------------------------------------------------------------------
make "$T/fx-clean" voice 3
rh clean "$T/fx-clean" fetch
C="$(state clean)"
mkdir -p "$C/check" "$C/.claude/skills/human-review" "$C/previous" && echo r >"$C/research.md" && echo s >"$C/.claude/skills/human-review/SKILL.md" && echo c >"$C/check/7.md" && echo l >"$C/lint.json"
mkdir -p "$C/.raw-next" && echo half >"$C/.raw-next/prs.jsonl"
rh clean "$T/fx-clean" clean; rc=$?
left="$(cd "$C" && find . -type f | sort | tr '\n' ' ')"
[ "$rc" -eq 0 ] && [ ! -e "$C/raw" ] && [ ! -e "$C/.raw-next" ] && [ "$left" = "./.claude/skills/human-review/SKILL.md ./check/7.md ./ignore.json ./lint.json ./meta.json ./research.md " ] \
    && ok "clean removes raw/ (and an unfinished copy) and nothing else" || bad "clean: exit $rc left [$left]"
rh clean "$T/fx-clean" clean; rc=$?
[ "$rc" -eq 0 ] && grep -q "nothing to remove" "$T/out" && ok "clean without raw/: exit 0, nothing to remove" || bad "clean again: exit $rc $(cat "$T/out")"

# --- 8b. upgrade: the read-only step 1 of an installed skill (audit a) --------------------------------------------------
# A skill built before the read-only step 1: the template with its rules filled, step 1 of before (git without the hooks
# guard, no "Read only." paragraph) and step 3 without the line that binds the sub-agents of /worfy:code-review.
TPL="$BIN/../skills/human-review-setup/template/SKILL.template.md"
U="$(state upg)/.claude/skills/human-review"; mkdir -p "$U"
node -e '
const fs = require("fs")
let t = fs.readFileSync(process.argv[1], "utf8").replace(/\r\n/g, "\n")
t = t.replace(/^\{\{rules: .*\}\}$/gm, "- A rule of this team [R1]")
t = t.replace(/git -c core\.hooksPath=\/dev\/null /g, "git ")
t = t.replace(/\nKeep `-c core\.hooksPath[\s\S]*?\n\n/, "\n")
t = t.replace(/\nRead only\.[\s\S]*?\n\n/, "\n")
t = t.replace(/ Paste the read-only paragraph of step 1[\s\S]*?either\./, "")
fs.writeFileSync(process.argv[2], t)' "$TPL" "$U/SKILL.md"
cp "$U/SKILL.md" "$T/upg-before.md"
step1() { awk '/^## 1\. /{p=1} /^## 2\. /{p=0} p' "$1"; }
rh upg "$FIX/filter" upgrade; rc=$?
P="$(state upg)/previous/SKILL-2026-06-01T00-00-00-step1.md"
[ "$rc" -eq 0 ] && [ "$(step1 "$U/SKILL.md")" = "$(step1 "$TPL")" ] && grep -q "upgraded step 1 and 3" "$T/out" \
    && ok "upgrade: step 1 of an old installed skill becomes the template's" || bad "upgrade: exit $rc $(cat "$T/out" "$T/err")"
grep -c "git -c core.hooksPath=/dev/null " "$U/SKILL.md" | grep -qx 2 && grep -q "^Read only\." "$U/SKILL.md" \
    && ok "upgrade: both git commands of step 1 run with hooks off, and the Read only paragraph is there" || bad "upgrade: step 1 lacks the hooks guard or Read only"
[ "$(tr -s ' \n' '  ' <"$U/SKILL.md" | grep -o "Paste the read-only paragraph of step 1" | wc -l | tr -d ' ')" = 1 ] \
    && tr -s ' \n' '  ' <"$U/SKILL.md" | grep -q "that task is the spec. Paste the read-only paragraph of step 1 into the brief of each of its sub-agents too" \
    && ok "upgrade: step 3 binds the sub-agents of /worfy:code-review to the read-only paragraph, once" || bad "upgrade: step 3 line missing or twice"
[ "$(grep -c '\[R1\]$' "$U/SKILL.md")" = "$(grep -c '\[R1\]$' "$T/upg-before.md")" ] && cmp -s "$P" "$T/upg-before.md" \
    && ok "upgrade: no rule changes, the file before is kept in previous/" || bad "upgrade: rules changed or no copy of before at $P"
cp "$U/SKILL.md" "$T/upg-after.md"
rh upg "$FIX/filter" upgrade; rc=$?
[ "$rc" -eq 0 ] && grep -q "^up to date" "$T/out" && cmp -s "$U/SKILL.md" "$T/upg-after.md" && [ "$(ls "$(state upg)/previous" | wc -l | tr -d ' ')" = 1 ] \
    && ok "upgrade again: up to date, nothing written" || bad "upgrade again: exit $rc $(cat "$T/out")"
rh upgnone "$FIX/filter" upgrade; rc=$?
[ "$rc" -eq 0 ] && grep -q "nothing to upgrade" "$T/out" && [ ! -e "$(state upgnone)" ] \
    && ok "upgrade without an installed skill: exit 0, writes nothing" || bad "upgrade none: exit $rc $(cat "$T/out")"
B="$(state upgbad)/.claude/skills/human-review"; mkdir -p "$B" && printf '# a reviewer by hand\n\nNo steps.\n' >"$B/SKILL.md"
rh upgbad "$FIX/filter" upgrade; rc=$?
[ "$rc" -eq 1 ] && grep -q "human-review-setup" "$T/err" && [ "$(cat "$B/SKILL.md")" = "$(printf '# a reviewer by hand\n\nNo steps.')" ] && [ ! -e "$(state upgbad)/previous" ] \
    && ok "upgrade of a skill with no step 1: exit 1, says to build it again, writes nothing" || bad "upgrade bad: exit $rc $(cat "$T/err")"

# --- 8c. put: a text into the private folder under a closed list of names ------------------------------
make "$T/fx-put" voice 3
rh put "$T/fx-put" fetch
Q="$(state put)"
# put_ <name> <text> [args…]: the text on stdin
put_() { local name="$1" text="$2"; shift 2; printf '%s' "$text" | rh put "$T/fx-put" put "$name" "$@"; }
tree() { (cd "$1" && find . | sort | tr '\n' ' '); }
while IFS='|' read -r name text; do
    put_ "$name" "$text"; rc=$?
    [ "$rc" -eq 0 ] && [ "$(cat "$Q/$name")" = "$text" ] && grep -q "^wrote $name" "$T/out" && ok "put $name" || bad "put $name: exit $rc $(cat "$T/err")"
done <<'NAMES'
raw/stats.json|{"a":1}
raw/reviewers.json|{"mira-dev":"reviewer A"}
raw/batches.json|[]
raw/analysis/src-1.jsonl|{"tier":"nit"}
raw/skill/SKILL.md|# draft
raw/skill/voice-examples.md|# examples
raw/skill/research.md|## R1 — x
raw/skill/lint.json|{"schema":1}
raw/skill/empty-draft.json|{"tiers":[]}
raw/check/web-412-draft.json|{"payload":{}}
raw/check/.github-7-pairs.json|[]
raw/check/web-412-verdicts.json|{"pairs":[]}
raw/refresh/new.json|{"comments":0}
raw/refresh/held_out.json|[]
raw/refresh/check.json|{}
raw/refresh/research-before.md|# before
raw/refresh/research.md|# now
raw/refresh/diff.md|# diff
raw/refresh/check/web-412.md|# page
research.md|# Research — «кавычки» $HOME `x`
lint.json|{"schema":1,"forbidden":[]}
check/web-412.md|# a page
previous/research-2026-06-01.md|# old
.claude/skills/human-review/SKILL.md|# skill
.claude/skills/human-review/voice-examples.md|# voices
NAMES
[ "$(cat "$Q/raw/prs.jsonl" | wc -l | tr -d ' ')" -gt 0 ] && ! find "$Q" -name '*.tmp' | grep -q . && ok "put leaves raw/prs.jsonl and no temporary file" || bad "put: $(tree "$Q")"
printf 'from a file\n' >"$T/text.md"
rh put "$T/fx-put" put research.md --from "$(node_path "$T/text.md")" </dev/null; rc=$?
[ "$rc" -eq 0 ] && cmp -s "$Q/research.md" "$T/text.md" && ok "put --from takes the text of a file, and replaces the file before" || bad "put --from: exit $rc $(cat "$T/err")"
: | rh put "$T/fx-put" put raw/analysis/quiet.jsonl; rc=$?
[ "$rc" -eq 0 ] && [ -f "$Q/raw/analysis/quiet.jsonl" ] && ok "put: a batch without a comment is an empty .jsonl" || bad "put empty jsonl: exit $rc $(cat "$T/err")"

before="$(tree "$Q")"; outside="$(ls -A "$HH/projects/put" "$HH/projects/put/state" "$T/r/put")"
for name in notes.md raw raw/ raw/prs.jsonl raw/x.txt raw/sub/x.json raw/analysis/x.json raw/analysis/a/b.jsonl raw/skill/run.mjs raw/check/web.json raw/refresh/other.json \
    check/web.md check/x/web-1.md previous/research-new.md previous/SKILL-2026-06-01.md .claude/settings.json .claude/skills/human-review/run.sh .claude/skills/other/SKILL.md \
    ignore.json Research.md RAW/x.json ../research.md raw/../research.md raw/../../../profile.json raw/analysis/../../research.md ./research.md .. \
    "$Q/research.md" /etc/x.json 'C:/x/research.md' 'raw\x.json' 'raw/a\..\..\x.json' 'raw/a:b.json' "raw/a
b.json"; do
    printf '{}' | MSYS2_ARG_CONV_EXCL='*' rh put "$T/fx-put" put "$name"; rc=$?
    [ "$rc" -eq 2 ] && grep -q "is no file put writes" "$T/err" && ok "put refuses the name $(printf '%q' "$name")" || bad "put $name: exit $rc $(cat "$T/out" "$T/err")"
done
[ "$(tree "$Q")" = "$before" ] && cmp -s "$Q/research.md" "$T/text.md" && [ "$(ls -A "$HH/projects/put" "$HH/projects/put/state" "$T/r/put")" = "$outside" ] \
    && ok "put: after the refusals nothing is written, in the folder or beside it" || bad "put wrote: $(tree "$Q")"
bad_text() { # <what> <name> <text> <part of the reason>
    put_ "$2" "$3"; rc=$?
    [ "$rc" -eq 1 ] && grep -q "$4" "$T/err" && [ "$(tree "$Q")" = "$before" ] && ok "put refuses $1" || bad "put $1: exit $rc $(cat "$T/out" "$T/err")"
}
bad_text "an empty text: the command before the pipe failed" research.md "" "no text"
bad_text "a .json that is not JSON" raw/stats.json '{"a":' "not valid JSON"
bad_text "a .jsonl with a line that is not JSON" raw/analysis/src-1.jsonl '{"a":1}
half' "src-1.jsonl is not valid JSON at line 2, column 1$"
# The line names the place, never the text: the parser's own reason quotes it, and what a script prints stays in the transcript.
bad_text "a comment that is not JSON, without a word of it" raw/lint-out.json '{"body": zebra crossing}' "raw/lint-out.json is not valid JSON at line 1, column 10$"
grep -q zebra "$T/err" && bad "put repeats the refused text: $(cat "$T/err")" || ok "put does not repeat the refused text"
bad_text "an empty text for a .jsonl that has lines: the command before the pipe failed" raw/analysis/src-1.jsonl "" "no text"
cmp -s "$Q/research.md" "$T/text.md" && [ "$(cat "$Q/raw/stats.json")" = '{"a":1}' ] && ok "put: a refused text leaves the file before" || bad "put replaced a file by a refused text"
rh put "$T/fx-put" put research.md --from "$T/none.md"; rc=$?
[ "$rc" -eq 1 ] && grep -q "none.md" "$T/err" && ok "put --from a missing file: exit 1" || bad "put --from missing: exit $rc $(cat "$T/err")"

# The file is replaced whole, by a rename: a reader that holds the file before keeps its text.
node -e 'require("fs").linkSync(process.argv[1], process.argv[2])' "$(node_path "$Q/research.md")" "$(node_path "$T/held.md")"
put_ research.md "# new"; rc=$?
[ "$rc" -eq 0 ] && [ "$(cat "$Q/research.md")" = "# new" ] && cmp -s "$T/held.md" "$T/text.md" && ok "put replaces the file, it does not write into the one before" || bad "put wrote into the file before: exit $rc $(cat "$T/held.md")"
mkdir -p "$Q/check/web-9.md"; before="$(tree "$Q")"
put_ check/web-9.md "# page"; rc=$?
[ "$rc" -eq 1 ] && [ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && grep -q "^review-history: " "$T/err" && [ "$(tree "$Q")" = "$before" ] \
    && ok "put where a folder lies: exit 1 with one line, no temporary file left" || bad "put onto a folder: exit $rc $(cat "$T/err") $(tree "$Q")"
rmdir "$Q/check/web-9.md"

# meta.json: the keys of the skill only, the others stay
put_ meta.json '{"kept_at":"2026-06-01T00:00:00Z","decision":{"choice":"keep"}}'; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield kept_at <"$Q/meta.json")" = "2026-06-01T00:00:00Z" ] && [ "$(jfield decision.choice <"$Q/meta.json")" = keep ] && [ "$(jfield window.months <"$Q/meta.json")" = 12 ] \
    && ok "put meta.json changes the keys it is given and keeps the rest" || bad "put meta.json: exit $rc $(cat "$T/err" "$Q/meta.json")"
put_ meta.json '{"held_out":[],"check":{},"analysed_through":"x","analysed_pull_requests":3}'; rc=$?
[ "$rc" -eq 0 ] && [ "$(jfield analysed_pull_requests <"$Q/meta.json")" = 3 ] && [ "$(jfield kept_at <"$Q/meta.json")" = "2026-06-01T00:00:00Z" ] \
    && ok "put meta.json: every key of the skill" || bad "put meta.json keys: exit $rc $(cat "$T/err")"
cp "$Q/meta.json" "$T/meta-before.json"
for text in '{"counts":{},"kept_at":"y"}' '{}' '[]' 'null'; do
    put_ meta.json "$text"; rc=$?
    [ "$rc" -eq 1 ] && cmp -s "$Q/meta.json" "$T/meta-before.json" && ok "put meta.json refuses $text" || bad "put meta.json $text: exit $rc"
done
mv "$Q/meta.json" "$T/meta-away.json"; put_ meta.json '{"kept_at":"y"}'; rc=$?
[ "$rc" -eq 1 ] && grep -q "run review-history fetch first" "$T/err" && [ ! -e "$Q/meta.json" ] && ok "put meta.json without a meta.json: refused, none is made" || bad "put meta.json without one: exit $rc $(cat "$T/err")"
printf '{\n  "kept_at": zebra crossing\n}\n' >"$Q/meta.json"; put_ meta.json '{"kept_at":"y"}'; rc=$?
[ "$rc" -eq 1 ] && grep -q "meta.json is not valid JSON at line 2, column 14$" "$T/err" && ! grep -q zebra "$T/err" && ok "a broken meta.json: the place, not a piece of its text" || bad "broken meta.json: exit $rc $(cat "$T/err")"
rm -f "$Q/meta.json"
mkdir "$Q/meta.json"; put_ meta.json '{"kept_at":"y"}'; rc=$?
[ "$rc" -eq 1 ] && grep -q "meta.json not read: " "$T/err" && ok "a meta.json that cannot be read: named, and not called broken JSON" || bad "unreadable meta.json: exit $rc $(cat "$T/err")"
rmdir "$Q/meta.json"
mv "$T/meta-away.json" "$Q/meta.json"
put_ raw/x.json '{}' ; rh put "$T/fx-put" clean
put_ raw/x.json '{}'; rc=$?
[ "$rc" -eq 1 ] && [ ! -e "$Q/raw" ] && ok "put into raw/ after clean: refused, raw/ does not come back" || bad "put after clean: exit $rc"
rh put "$T/fx-put" put; rc=$?
[ "$rc" -eq 2 ] && ok "put without a name: usage, exit 2" || bad "put without a name: exit $rc"
rh put "$T/fx-put" clean --from x; [ $? -eq 2 ] && rh put "$T/fx-put" put research.md --refresh; [ $? -eq 2 ] && ok "--from goes with put only, --refresh with install only" || bad "flags of put and install"

# A symbolic link anywhere on the way: refused, and what it points at stays.
if on_windows; then echo "skip symbolic links: Git Bash makes copies"; else
    L="$(state putlink)"; mkdir -p "$L/raw" "$T/target"; echo keep >"$T/target/research.md"
    link_case() { # <what> <name>
        printf '{}' | rh putlink "$T/fx-put" put "$2"; rc=$?
        [ "$rc" -eq 1 ] && grep -q "symbolic link" "$T/err" && [ "$(ls "$T/target")" = research.md ] && [ "$(cat "$T/target/research.md")" = keep ] && ok "put refuses $1" || bad "put $1: exit $rc $(cat "$T/err")"
    }
    ln -s "$T/target/research.md" "$L/research.md"; link_case "a file that is a link" research.md
    ln -s "$T/target/new.json" "$L/lint.json"; link_case "a link to no file" lint.json
    ln -s "$T/target" "$L/check"; link_case "a folder that is a link" check/web-1.md
    mv "$L" "$T/moved" && ln -s "$T/target" "$L"; link_case "a private folder that is a link" lint.json
fi

# --- 8d. install: the draft of raw/ in place of the installed files ------------------------------------------------------
I="$(state inst)"; S="$I/.claude/skills/human-review"; mkdir -p "$I/raw/skill"
rh inst "$FIX/filter" install; rc=$?
[ "$rc" -eq 1 ] && grep -q "raw/skill/SKILL.md" "$T/err" && [ ! -e "$S" ] && ok "install without a whole draft: exit 1, names the file, changes nothing" || bad "install without a draft: exit $rc $(cat "$T/err")"
draft() { for x in SKILL.md voice-examples.md lint.json; do echo "$1 $x" >"$I/raw/skill/$x"; done; }
draft one; echo "one research.md" >"$I/research.md"
rh inst "$FIX/filter" install; rc=$?
[ "$rc" -eq 0 ] && [ "$(cat "$S/SKILL.md" "$S/voice-examples.md" "$I/lint.json" | tr '\n' ' ')" = "one SKILL.md one voice-examples.md one lint.json " ] && [ ! -e "$I/previous" ] \
    && ok "install: the first build, nothing to keep" || bad "install first: exit $rc $(cat "$T/err") $(tree "$I")"
# LC_ALL=C here and below: a UTF-8 locale of macOS sorts lint before SKILL, in ls and in a glob.
draft two; mkdir -p "$I/check"; echo page >"$I/check/web-1.md"
rh inst "$FIX/filter" install; rc=$?
[ "$rc" -eq 0 ] && [ "$(cat "$S/SKILL.md")" = "two SKILL.md" ] && [ "$(LC_ALL=C ls "$I/previous" | tr '\n' ' ')" = "SKILL-2026-06-01T00-00-00.md lint-2026-06-01T00-00-00.json voice-examples-2026-06-01T00-00-00.md " ] \
    && [ "$(cat "$I/previous/SKILL-2026-06-01T00-00-00.md")" = "one SKILL.md" ] && [ "$(cat "$I/research.md")" = "one research.md" ] && [ -f "$I/check/web-1.md" ] \
    && ok "install: the files before go to previous/, research.md and check/ stay" || bad "install again: exit $rc $(cat "$T/err") $(tree "$I")"
draft three
rh inst "$FIX/filter" install --refresh; rc=$?
[ "$rc" -eq 1 ] && grep -q "raw/refresh/research.md" "$T/err" && [ "$(cat "$S/SKILL.md")" = "two SKILL.md" ] && ok "install --refresh without its research.md: exit 1, nothing changes" || bad "install --refresh without research: exit $rc"
mkdir -p "$I/raw/refresh/check"; echo "three research.md" >"$I/raw/refresh/research.md"; echo new >"$I/raw/refresh/check/web-2.md"
echo half >"$I/raw/refresh/check/web-2.md.99.tmp"
REVIEW_HISTORY_NOW="2026-07-01T00:00:00Z" rh inst "$FIX/filter" install --refresh; rc=$?
[ "$rc" -eq 0 ] && [ "$(cat "$S/SKILL.md" "$I/research.md" | tr '\n' ' ')" = "three SKILL.md three research.md " ] && [ "$(ls "$I/check")" = web-2.md ] \
    && [ "$(cat "$I/previous/check-2026-07-01T00-00-00/web-1.md")" = page ] && [ "$(cat "$I/previous/research-2026-07-01T00-00-00.md")" = "one research.md" ] \
    && ok "install --refresh: research.md and the pages of check/ too, the ones before kept in previous/; only pages <PR>.md are taken" || bad "install --refresh: exit $rc $(cat "$T/err") $(tree "$I")"
# Two more in the same second: every copy in previous/ stays as it was.
sums() { (cd "$I/previous" && find . -type f | sort | while read -r x; do echo "$x $(cat "$x")"; done); }
kept="$(sums)"
for n in four five; do draft "$n"; REVIEW_HISTORY_NOW="2026-07-01T00:00:00Z" rh inst "$FIX/filter" install --refresh || bad "install $n: $(cat "$T/err")"; done
[ -z "$(comm -23 <(echo "$kept") <(sums))" ] && [ "$(cat "$S/SKILL.md")" = "five SKILL.md" ] && grep -q "three SKILL.md" <<<"$(sums)" && grep -q "four SKILL.md" <<<"$(sums)" \
    && ok "install twice in one second: no copy in previous/ is written over" || bad "install in one second: before [$kept] now [$(sums)]"
# A failure in the middle: every file before is in previous/ already, and the error is one line.
draft six; rm "$I/raw/skill/voice-examples.md"; mkdir "$I/raw/skill/voice-examples.md"
REVIEW_HISTORY_NOW="2026-08-01T00:00:00Z" rh inst "$FIX/filter" install; rc=$?
[ "$rc" -eq 1 ] && [ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && [ "$(LC_ALL=C; cat "$I"/previous/*-2026-08-01T00-00-00.* | tr '\n' ' ')" = "five SKILL.md five lint.json five voice-examples.md " ] && ! find "$I" -name '*.tmp' ! -path '*/raw/*' | grep -q . \
    && ok "install that fails in the middle: every file before was kept first, one line, no temporary file" || bad "install failing: exit $rc $(cat "$T/err") $(tree "$I")"
rmdir "$I/raw/skill/voice-examples.md"
if on_windows; then :; else
    draft seven; mkdir -p "$T/away"; echo secret >"$T/away/SKILL.md"
    linked() { # <what> <the path that is a link>
        local was; was="$(cat "$S/SKILL.md")"
        mv "$2" "$T/was"; ln -s "$T/away${3:-}" "$2"
        rh inst "$FIX/filter" install; rc=$?
        [ "$rc" -eq 1 ] && grep -q "symbolic link" "$T/err" && [ "$(ls "$T/away")" = SKILL.md ] && [ "$(cat "$T/away/SKILL.md")" = secret ] && ok "install refuses $1" || bad "install $1: exit $rc $(cat "$T/err")"
        rm "$2"; mv "$T/was" "$2"
        [ "$(cat "$S/SKILL.md")" = "$was" ] || bad "install $1 changed the installed skill"
    }
    linked "a draft that is a link" "$I/raw/skill/SKILL.md" /SKILL.md
    linked "an installed file that is a link" "$S/SKILL.md" /SKILL.md
    linked "a previous/ that is a link" "$I/previous"
fi

# --- 8e. a file or a folder another process has open (Windows: rename answers EPERM for that moment) ---------------------
. "$HERE/busy-rename.sh"
B="$(state busy)"
busy_rename 5 human-review/raw "$T/busy.log" rh busy "$FIX/filter" fetch; rc=$?
[ "$rc" -eq 0 ] && [ -f "$B/raw/prs.jsonl" ] && [ "$(busy_tries "$T/busy.log")" -eq 6 ] \
    && ok "fetch, raw/ is open elsewhere: five renames refused, the sixth writes" || bad "fetch, busy raw/: exit $rc, $(busy_tries "$T/busy.log") tries, $(cat "$T/err")"
mkdir -p "$B/raw/skill" "$B/raw/refresh/check" "$B/check"
for x in SKILL.md voice-examples.md lint.json; do echo "one $x" >"$B/raw/skill/$x"; done
echo research >"$B/raw/refresh/research.md"; echo page >"$B/raw/refresh/check/web-2.md"; echo page >"$B/check/web-1.md"
busy_rename 5 human-review/SKILL.md "$T/busy.log" rh busy "$FIX/filter" install; rc=$?
[ "$rc" -eq 0 ] && [ "$(cat "$B/.claude/skills/human-review/SKILL.md")" = "one SKILL.md" ] && [ "$(busy_tries "$T/busy.log")" -eq 6 ] \
    && ok "install, an installed file is open elsewhere: five renames refused, the sixth writes" || bad "install, a busy file: exit $rc, $(busy_tries "$T/busy.log") tries, $(cat "$T/err")"
REVIEW_HISTORY_NOW="2026-07-01T00:00:00Z" busy_rename 5 previous/check-2026-07-01T00-00-00 "$T/busy.log" rh busy "$FIX/filter" install --refresh; rc=$?
[ "$rc" -eq 0 ] && [ -f "$B/previous/check-2026-07-01T00-00-00/web-1.md" ] && [ "$(ls "$B/check")" = web-2.md ] && [ "$(busy_tries "$T/busy.log")" -eq 6 ] \
    && ok "install --refresh, check/ is open elsewhere: five renames refused, the sixth keeps it in previous/" || bad "install --refresh, busy check/: exit $rc, $(busy_tries "$T/busy.log") tries, $(cat "$T/err")"

# --- 9. usage ------------------------------------------------------------------------------------------------------------
rh filt "$FIX/filter" probe --since 2026-01-01; rc=$?
[ "$rc" -eq 2 ] && ok "--since with probe: usage, exit 2" || bad "usage since: exit $rc"
rh filt "$FIX/filter" fetch --since yesterday; rc=$?
[ "$rc" -eq 2 ] && ok "--since without a date: usage, exit 2" || bad "usage date: exit $rc"
(cd "$T" && env HOME="$H" HARNESS_HOME="$HH" node "$RH" probe) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" -eq 3 ] && grep -q "not a registered project" "$T/err" && ok "outside a registered project: exit 3" || bad "unregistered: exit $rc $(cat "$T/err")"

# --- 10. the profile contract ---------------------------------------------------------------------------------------------
README="${PROFILES_README:-$BIN/../profiles/README.md}"
sec="$(awk '/^## Where it lives/{p=1;next} /^## /{p=0} p' "$README")"
grep -q "^    human-review/ " <<<"$sec" && grep -q "(bin/review-history: raw/" <<<"$sec" \
    && ok "profiles/README.md: state/human-review/ in the tree of Where it lives" || bad "profiles/README.md: no human-review/ under state/ in Where it lives"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "nothing written into the real ~/.claude" || bad "the real home changed: $(real_home_diff "$home_before" "$home_after")"
echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
